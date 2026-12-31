// The workflows in .github/workflows/: the rules every one of them follows, how deploy.yml calls
// deploy-site.yml, and the shell steps that decide something, run here against stub commands.
import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const DIR = join(import.meta.dir, "../.github/workflows");
const ENVIRONMENT = "cloudflare-production";

/** Any way to reach a secret: secrets.X, secrets['X'], toJSON(secrets), `secrets: inherit`. */
const SECRETS = /\bsecrets\b/i;

/** A GitHub expression, as the workflows spell it. */
const gh = (expression: string) => `\${{ ${expression} }}`;

type Step = {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  "continue-on-error"?: unknown;
  env?: Record<string, unknown>;
};
type Job = {
  if?: string;
  needs?: string;
  uses?: string;
  with?: Record<string, unknown>;
  secrets?: unknown;
  environment?: unknown;
  concurrency?: unknown;
  permissions?: unknown;
  outputs?: Record<string, string>;
  "continue-on-error"?: unknown;
  strategy?: { "fail-fast"?: boolean; matrix?: Record<string, unknown> };
  env?: Record<string, unknown>;
  steps?: Step[];
};
type Workflow = {
  on: Record<string, unknown>;
  permissions?: unknown;
  concurrency?: unknown;
  env?: Record<string, unknown>;
  jobs: Record<string, Job>;
};

const workflows: Record<string, Workflow> = Object.fromEntries(
  readdirSync(DIR)
    .sort()
    .map((file) => [
      file,
      Bun.YAML.parse(readFileSync(join(DIR, file), "utf8")) as Workflow,
    ]),
);

const jobs = Object.entries(workflows).flatMap(([file, workflow]) =>
  Object.entries(workflow.jobs).map(([name, job]) => ({
    file,
    workflow,
    name,
    job,
  })),
);
const steps = jobs.flatMap(({ job, ...rest }) =>
  (job.steps ?? []).map((step) => ({
    ...rest,
    job,
    step,
    where: `${rest.file}: ${rest.name}: ${step.name}`,
  })),
);

/** The commands of a script that mention wrangler, with continued lines joined. */
function wranglerCommands(run: string): string[] {
  return run
    .replace(/\\\n\s*/g, " ")
    .split(/\n|;|&&|\|\|/)
    .map((line) => line.trim())
    .filter(
      (line) => /(^|[\s/])wrangler\s/.test(line) && !line.startsWith("#"),
    );
}
const wrangler = steps.flatMap(({ step, ...rest }) =>
  wranglerCommands(step.run ?? "").map((command) => ({
    ...rest,
    step,
    command,
  })),
);

describe("every workflow", () => {
  test("is one of the four", () => {
    expect(Object.keys(workflows)).toEqual([
      "ci.yml",
      "deploy-site.yml",
      "deploy.yml",
      "preview.yml",
    ]);
  });

  test("can only read the repository", () => {
    for (const [file, { permissions }] of Object.entries(workflows))
      expect([file, permissions]).toEqual([file, { contents: "read" }]);
    expect(jobs.filter(({ job }) => job.permissions !== undefined)).toEqual([]);
  });

  test("pins each action to a commit", () => {
    const used = steps.flatMap(({ step }) => step.uses ?? []);
    expect(used.length).toBeGreaterThan(0);
    for (const uses of used)
      expect(uses).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  test("passes values to shell only through env", () => {
    const inline = steps.filter(({ step }) => step.run?.includes("${{"));
    expect(inline.map(({ where }) => where)).toEqual([]);
  });

  test("uses a secret only in a job of the production environment", () => {
    // a preview reads the environment's token but is not recorded as a deployment
    const using = jobs.filter(({ job }) => SECRETS.test(JSON.stringify(job)));
    expect(using.map(({ file, name }) => [file, name])).toEqual([
      ["deploy-site.yml", "deploy"],
      ["deploy.yml", "site"], // only passes them on: `secrets: inherit`
      ["preview.yml", "preview"],
    ]);
    expect(
      jobs
        .filter(({ job }) => job.environment !== undefined)
        .map(({ file, name, job }) => [file, name, job.environment]),
    ).toEqual([
      ["deploy-site.yml", "deploy", ENVIRONMENT],
      ["preview.yml", "preview", { name: ENVIRONMENT, deployment: false }],
    ]);
  });
});

test("every output that is read is one that is written", () => {
  for (const { file, workflow, name, job } of jobs) {
    const text = JSON.stringify(job);
    for (const [ref, id, output] of text.matchAll(
      /\bsteps\.([\w-]+)\.outputs\.([\w-]+)/g,
    )) {
      const step = job.steps?.find((s) => s.id === id);
      const written = step?.run?.includes(`echo "${output}=`) ?? false;
      expect([file, name, ref, written]).toEqual([file, name, ref, true]);
    }
    for (const [ref, id, output] of text.matchAll(
      /\bneeds\.([\w-]+)\.outputs\.([\w-]+)/g,
    )) {
      const written =
        job.needs === id && output in (workflow.jobs[id].outputs ?? {});
      expect([file, name, ref, written]).toEqual([file, name, ref, true]);
    }
  }
});

describe("wrangler", () => {
  test("is always told which Worker, from the job's site", () => {
    // without --name it silently takes the name of package.json, or of the folder
    expect(wrangler.length).toBe(3);
    for (const { where, workflow, job, step, command } of wrangler) {
      expect([where, command]).toEqual([
        where,
        expect.stringContaining(' --name "$SITE-site"'),
      ]);
      const env = { ...workflow.env, ...job.env, ...step.env };
      expect([where, env.SITE]).toEqual([
        where,
        expect.stringMatching(/^\$\{\{ (inputs|matrix)\.site \}\}$/),
      ]);
    }
  });

  test("deploys only in deploy-site.yml; CI does a dry run and a preview an upload", () => {
    const kind = (command: string) => {
      if (/ wrangler versions upload /.test(command)) return "upload";
      if (!/ wrangler deploy /.test(command)) return command;
      return command.includes(" --dry-run") ? "dry run" : "deploy";
    };
    expect(wrangler.map((w) => [w.file, w.name, kind(w.command)])).toEqual([
      ["ci.yml", "site", "dry run"],
      ["deploy-site.yml", "deploy", "deploy"],
      ["preview.yml", "preview", "upload"],
    ]);
  });
});

test("only the production build switches the analytics beacon on", () => {
  const mentions = steps.filter(({ step }) =>
    JSON.stringify(step).includes("HUGO_CF_BEACON"),
  );
  expect(mentions.map(({ where }) => where)).toEqual([
    "deploy-site.yml: deploy: Build from the tag",
  ]);
  expect(mentions[0].step.env).toEqual({ HUGO_CF_BEACON: "on" });
  // nor on a whole job or workflow
  for (const { workflow, job } of jobs)
    expect({ ...workflow.env, ...job.env }).not.toHaveProperty(
      "HUGO_CF_BEACON",
    );
});

describe("one site never stops another", () => {
  const matrixJobs = () => [
    { job: workflows["ci.yml"].jobs.site, list: "sites" },
    { job: workflows["deploy.yml"].jobs.site, list: "list" },
  ];

  test("each site is a matrix job of its own, and a failure cancels no other", () => {
    for (const { job, list } of matrixJobs()) {
      expect(job.strategy).toEqual({
        "fail-fast": false,
        matrix: { site: gh(`fromJSON(needs.${list}.outputs.sites)`) },
      });
      expect(job.needs).toBe(list);
    }
  });

  test("an empty list to deploy skips the matrix, which GitHub would reject", () => {
    expect(workflows["deploy.yml"].jobs.site.if).toBe(
      "needs.list.outputs.sites != '[]'",
    );
  });

  test("the deploy queue is per site, and only a run that deploys joins it", () => {
    // a group on deploy.yml, on its calling job or on deploy-site.yml's check would let a
    // scheduled run with nothing to deploy replace a waiting deploy
    const groups = [
      ...Object.entries(workflows).map(([file, w]) => [file, w.concurrency]),
      ...jobs.map(({ file, name, job }) => [
        `${file}: ${name}`,
        job.concurrency,
      ]),
    ].filter(([, concurrency]) => concurrency !== undefined);
    expect(groups).toEqual([
      [
        "ci.yml",
        { group: `ci-${gh("github.ref")}`, "cancel-in-progress": true },
      ],
      [
        "preview.yml",
        { group: `preview-${gh("inputs.site")}`, "cancel-in-progress": false },
      ],
      [
        "deploy-site.yml: deploy",
        { group: `deploy-${gh("inputs.site")}`, "cancel-in-progress": false },
      ],
    ]);
    expect(workflows["deploy-site.yml"].jobs.deploy.if).toBe(
      "needs.check.outputs.deploy == 'true'",
    );
  });
});

/** The named steps of a job, each as [name, what it runs], for the names given. */
function runs(job: Job, ...names: string[]) {
  return (job.steps ?? [])
    .filter((step) => names.includes(step.name ?? ""))
    .map((step) => [step.name, step.run?.trim()]);
}

describe("ci.yml", () => {
  const ci = workflows["ci.yml"];

  test("starts on pushes and pull requests only", () => {
    // pull_request_target would run a fork's code with this repository's rights
    expect(ci.on).toEqual({ push: null, pull_request: null });
  });

  test("reaches no secret", () => {
    expect(readFileSync(join(DIR, "ci.yml"), "utf8")).not.toMatch(SECRETS);
  });

  test("checks the links, the reference layout and the tests of each site", () => {
    expect(
      runs(
        ci.jobs.site,
        "Check links",
        "Check the API reference layout",
        "Test the site",
      ),
    ).toEqual([
      ["Check links", "bun scripts/check-links.ts public"],
      [
        "Check the API reference layout",
        "bun scripts/check-reference.ts public",
      ],
      ["Test the site", 'scripts/test-site.sh "$SITE"'],
    ]);
  });

  test("no failure is let through and no step is skipped", () => {
    for (const job of Object.values(ci.jobs))
      for (const part of [job, ...(job.steps ?? [])]) {
        expect(part).not.toHaveProperty("continue-on-error");
        expect(part).not.toHaveProperty("if");
      }
  });
});

describe("deploy-site.yml", () => {
  const { check, deploy } = workflows["deploy-site.yml"].jobs;

  test("the link check stops the deploy, and the reference check only warns", () => {
    expect(
      runs(
        deploy,
        "Build from the tag",
        "Check version.txt",
        "Check links",
        "Check the API reference layout",
        "Deploy",
      ).map(([name]) => name),
    ).toEqual([
      "Build from the tag",
      "Check version.txt",
      "Check links",
      "Check the API reference layout",
      "Deploy",
    ]);
    expect(runs(deploy, "Check links")).toEqual([
      ["Check links", "bun scripts/check-links.ts public"],
    ]);
    const lenient = [
      check,
      deploy,
      ...(check.steps ?? []),
      ...(deploy.steps ?? []),
    ]
      .filter((part) => part["continue-on-error"] !== undefined)
      .map((part) => [(part as Step).name, part["continue-on-error"]]);
    expect(lenient).toEqual([["Check the API reference layout", true]]);
    // an `if:` could run a step after a failure, or skip a check
    for (const step of deploy.steps ?? [])
      expect(step).not.toHaveProperty("if");
  });

  test("the check hands the version it resolved to the comparison and the deploy", () => {
    const decide = check.steps?.find((s) => s.id === "decide");
    expect(decide?.env).toEqual({
      EVENT: gh("github.event_name"),
      PUBLISHED: gh("steps.version.outputs.published"),
      VERSION: gh("steps.version.outputs.version"),
    });
    expect(check.outputs).toEqual({
      deploy: gh("steps.decide.outputs.deploy"),
      tag: gh("steps.version.outputs.tag"),
      version: gh("steps.version.outputs.version"),
    });
    expect(deploy.needs).toBe("check");
    expect(deploy.env).toMatchObject({
      TAG: gh("needs.check.outputs.tag"),
      VERSION: gh("needs.check.outputs.version"),
    });
  });
});

describe("deploy.yml", () => {
  const { on, jobs } = workflows["deploy.yml"] ?? { jobs: {} };

  test("starts every 15 minutes, on a push to main, and by hand with a site", () => {
    expect(on).toEqual({
      schedule: [{ cron: "*/15 * * * *" }],
      push: { branches: ["main"] },
      workflow_dispatch: {
        inputs: {
          site: expect.objectContaining({ required: true, type: "string" }),
        },
      },
    });
  });

  test("checks out full history, which holds the commit before the push", () => {
    const checkout = jobs.list.steps?.find((s) =>
      s.uses?.startsWith("actions/checkout@"),
    );
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
  });

  test("gives sites.ts the event, the input, the list and the push's commits", () => {
    const step = jobs.list.steps?.find((s) => s.id === "list");
    expect(step?.env).toEqual({
      EVENT: gh("github.event_name"),
      SITE_INPUT: gh("inputs.site"),
      AUTO_DEPLOY_SITES: gh("vars.AUTO_DEPLOY_SITES"),
      BEFORE: gh("github.event.before"),
      AFTER: gh("github.sha"),
    });
    expect(jobs.list.outputs).toEqual({
      sites: gh("steps.list.outputs.sites"),
    });
  });

  test("calls deploy-site.yml with the site and the secrets", () => {
    expect(jobs.site.uses).toBe("./.github/workflows/deploy-site.yml");
    expect(jobs.site.with).toEqual({ site: gh("matrix.site") });
    expect(jobs.site.secrets).toBe("inherit");
    expect(workflows["deploy-site.yml"].on).toEqual({
      workflow_call: {
        inputs: {
          site: expect.objectContaining({ required: true, type: "string" }),
        },
      },
    });
  });
});

describe("the shell steps", () => {
  const temps: string[] = [];
  afterAll(() => {
    for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  });

  /**
   * Runs a step's script as the runner does (`bash -e`) in an empty folder that holds only `files`.
   * A file with a `#!` is executable, and those in bin/ come first on PATH.
   */
  function run(
    file: string,
    job: string,
    name: string,
    files: Record<string, string>,
    env: Record<string, string>,
  ) {
    const step = workflows[file].jobs[job].steps?.find((s) => s.name === name);
    if (!step?.run) throw new Error(`${file}: ${job} has no step "${name}"`);
    const root = mkdtempSync(join(tmpdir(), "workflows-test-"));
    temps.push(root);
    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), contents);
      if (contents.startsWith("#!")) chmodSync(join(root, path), 0o755);
    }
    writeFileSync(join(root, "step.sh"), step.run);
    const out = Bun.spawnSync(["bash", "-e", "step.sh"], {
      cwd: root,
      env: {
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        GITHUB_OUTPUT: join(root, "output"),
        GITHUB_STEP_SUMMARY: join(root, "summary"),
        RUNNER_TEMP: root,
        ...env,
      },
    });
    const read = (path: string) =>
      existsSync(join(root, path))
        ? readFileSync(join(root, path), "utf8")
        : "";
    return {
      code: out.exitCode,
      log: out.stdout.toString() + out.stderr.toString(),
      output: Object.fromEntries(
        read("output")
          .split("\n")
          .filter(Boolean)
          .map((line) => line.split(/=(.*)/s).slice(0, 2)),
      ) as Record<string, string>,
      summary: read("summary"),
      read,
    };
  }

  const sh = (script: string) => `#!/usr/bin/env bash\n${script}\n`;
  /** resolve-version.sh: prints a tag, or exits 3 (not on npm yet) or 1 (an error) */
  const resolves = (result: string | number) =>
    typeof result === "string"
      ? sh(`echo ${result}`)
      : sh(`echo "the reason" >&2; exit ${result}`);

  describe("deploy.yml's list", () => {
    const list = (bun: string) =>
      run(
        "deploy.yml",
        "list",
        "List the sites to deploy",
        {
          "bin/bun": sh(
            `[ "$*" = "scripts/sites.ts deploy" ] || exit 9\n${bun}`,
          ),
        },
        {},
      );

    test("passes on the sites and names them in the summary", () => {
      const out = list(`echo '["a","b"]'`);
      expect(out.code).toBe(0);
      expect(out.output).toEqual({ sites: '["a","b"]' });
      expect(out.summary).toContain("a, b");
    });

    test("says why when there is nothing to deploy", () => {
      const out = list("echo '[]'");
      expect(out.code).toBe(0);
      expect(out.output).toEqual({ sites: "[]" });
      expect(out.summary).toContain(
        "None of the names in the repository variable `AUTO_DEPLOY_SITES` is a site, or this push touched none of the sites it names.",
      );
    });

    test("a refused request fails the job", () => {
      const out = list("echo '::error::refused' >&2; exit 1");
      expect(out.code).toBe(1);
      expect(out.output).toEqual({});
      expect(out.log).toContain("::error::refused");
    });

    test("a warning stays out of the list", () => {
      const out = list(`echo '::warning::typo' >&2; echo '["a"]'`);
      expect(out.output).toEqual({ sites: '["a"]' });
      expect(out.log).toContain("::warning::typo");
    });
  });

  describe("ci.yml's list", () => {
    const list = (sites: string) =>
      run(
        "ci.yml",
        "sites",
        "List the sites",
        {
          "bin/bun": sh(
            `[ "$*" = "scripts/sites.ts list" ] || exit 9\necho '${sites}'`,
          ),
        },
        {},
      );

    test("passes on every site", () => {
      const out = list('["a"]');
      expect(out.code).toBe(0);
      expect(out.output).toEqual({ sites: '["a"]' });
    });

    test("fails when there is no site, so a run that built none is never green", () => {
      const out = list("[]");
      expect(out.code).toBe(1);
      expect(out.log).toContain("::error::no site to check");
    });
  });

  describe("deploy-site.yml's check", () => {
    const SITE = "convex-example";
    const resolve = (result: string | number) =>
      run(
        "deploy-site.yml",
        "check",
        "Resolve the npm latest tag",
        { "scripts/resolve-version.sh": resolves(result) },
        { SITE },
      );

    test("a released version gives the tag", () => {
      const out = resolve("v1.2.3");
      expect(out.code).toBe(0);
      expect(out.output).toEqual({
        published: "true",
        tag: "v1.2.3",
        version: "1.2.3",
      });
    });

    test("not on npm yet ends green and says which site", () => {
      const out = resolve(3);
      expect(out.code).toBe(0);
      expect(out.output).toEqual({ published: "false" });
      expect(out.summary).toContain(`${SITE} is not on npm yet`);
      expect(out.log).toContain(`::warning::${SITE} is not on npm yet`);
    });

    test("any other failure fails the job", () => {
      const out = resolve(1);
      expect(out.code).toBe(1);
      expect(out.output).toEqual({});
    });

    /** `curl` is the stub's script; the default answers with the live version */
    const decide = (env: Record<string, string>, curl = "echo 1.2.3") =>
      run(
        "deploy-site.yml",
        "check",
        "Compare with the live site (scheduled runs)",
        { "bin/curl": sh(`echo "$@" > curl-args\n${curl}`) },
        { SITE, PUBLISHED: "true", VERSION: "1.2.3", ...env },
      );

    test("a schedule skips a site that is current", () => {
      const out = decide({ EVENT: "schedule" });
      expect(out.code).toBe(0);
      expect(out.output).toEqual({ deploy: "false" });
      expect(out.summary).toContain(`${SITE}.dev already serves 1.2.3`);
      expect(out.read("curl-args")).toContain(
        `https://${SITE}.dev/version.txt`,
      );
    });

    test("a schedule deploys on an older version, another page or no answer", () => {
      for (const curl of ["echo 1.2.2", "echo '<html>'", "exit 22", "yes"])
        expect(decide({ EVENT: "schedule" }, curl)).toMatchObject({
          code: 0,
          output: { deploy: "true" },
        });
    });

    test("a push or a run by hand deploys without asking the live site", () => {
      for (const EVENT of ["push", "workflow_dispatch"]) {
        const out = decide({ EVENT });
        expect(out.output).toEqual({ deploy: "true" });
        expect(out.read("curl-args")).toBe("");
      }
    });

    test("nothing deploys before the first release, whatever the event", () => {
      for (const EVENT of ["schedule", "push", "workflow_dispatch"])
        expect(
          decide({ EVENT, PUBLISHED: "false", VERSION: "" }).output,
        ).toEqual({ deploy: "false" });
    });
  });

  describe("deploy-site.yml's deploy", () => {
    test("builds exactly the tag", () => {
      const out = run(
        "deploy-site.yml",
        "deploy",
        "Build from the tag",
        { "scripts/build.sh": sh('echo "$REF"') },
        { TAG: "v1.2.3" },
      );
      expect(out.log).toBe("refs/tags/v1.2.3\n");
    });

    test("stops when the build isn't the npm version", () => {
      const built = (version: string) =>
        run(
          "deploy-site.yml",
          "deploy",
          "Check version.txt",
          { "public/version.txt": `${version}\n` },
          { SITE: "convex-example", TAG: "v1.2.3", VERSION: "1.2.3" },
        );
      expect(built("1.2.3").code).toBe(0);
      expect(built("1.2.2").code).toBe(1);
      expect(built("1.2.2").log).toContain("::error::convex-example");
    });
  });

  describe("ci.yml's build", () => {
    const build = (result: string | number) =>
      run(
        "ci.yml",
        "site",
        "Build the tag production would deploy",
        {
          "scripts/resolve-version.sh": resolves(result),
          "scripts/build.sh": sh('echo "built $REF"'),
        },
        { SITE: "convex-example", PRE_RELEASE_REF: "main" },
      );

    test("is of the released tag", () => {
      const out = build("v1.2.3");
      expect(out.code).toBe(0);
      expect(out.log).toBe("built refs/tags/v1.2.3\n");
    });

    test("is of the pre-release ref before the first release", () => {
      const out = build(3);
      expect(out.code).toBe(0);
      expect(out.log).toContain("::notice::convex-example is not on npm yet");
      expect(out.log).toContain("built main\n");
    });

    test("fails when the version can't be resolved", () => {
      const out = build(1);
      expect(out.code).toBe(1);
      expect(out.log).not.toContain("built");
    });
  });

  describe("preview.yml", () => {
    const SITE = "convex-example";
    const ADDRESS = `https://docs-${SITE}-site.sayedhfatimi.workers.dev`;

    test("builds the ref for the site's own preview address", () => {
      const out = run(
        "preview.yml",
        "preview",
        "Build",
        { "scripts/build.sh": sh('echo "$PREVIEW_BASE_URL"') },
        { SITE, REF: "main", PREVIEW_URL: `${ADDRESS}/` },
      );
      expect(out.log).toBe(`${ADDRESS}/\n`);
      const env = workflows["preview.yml"].jobs.preview.env ?? {};
      expect(String(env.PREVIEW_URL).replace(gh("inputs.site"), SITE)).toBe(
        `${ADDRESS}/`,
      );
    });

    const upload = (alias: string) =>
      run(
        "preview.yml",
        "preview",
        "Upload the preview version",
        {
          "bin/bunx": sh(
            `echo '{"type":"version-upload","version_id":"id","preview_url":"https://v","preview_alias_url":"${alias}"}' > "$WRANGLER_OUTPUT_FILE_PATH"`,
          ),
          "data/build.json": '{"commit":"0123456789"}',
        },
        {
          SITE,
          REF: "main",
          PREVIEW_URL: `${ADDRESS}/`,
          SITE_SHA: "abcdef0123",
          WRANGLER_OUTPUT_FILE_PATH: "record",
        },
      );

    test("reports the address, and fails when it isn't the one built for", () => {
      const out = upload(ADDRESS);
      expect(out.code).toBe(0);
      expect(out.summary).toContain(`### Preview of ${SITE} \`main\``);
      expect(out.summary).toContain(ADDRESS);
      expect(upload("https://docs-other.workers.dev").code).toBe(1);
      expect(upload("").code).toBe(1);
    });
  });
});
