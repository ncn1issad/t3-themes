import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const UPSTREAM_REPO = "SunkenInTime/t3-themes";
const FORK_OWNER = "ncn1issad";
const FORK_REPO = `${FORK_OWNER}/t3-themes`;
const SOURCE_CANDIDATES = ["catppuccin/t3-code", "ncn1issad/t3-code"];
const THEMES = [
  { id: "catppuccin-mocha-lavender", flavor: "Mocha" },
  { id: "catppuccin-macchiato-lavender", flavor: "Macchiato" },
  { id: "catppuccin-frappe-lavender", flavor: "Frappé" },
];

const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "true";
const token = process.env.T3_THEMES_SYNC_TOKEN || (dryRun ? process.env.GITHUB_TOKEN || "" : "");

if (!dryRun && !token) {
  console.error(
    "Missing T3_THEMES_SYNC_TOKEN secret (classic PAT with `public_repo` scope).",
  );
  process.exit(1);
}

function apiHeaders() {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "catppuccin-t3-themes-sync",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function ghApi(endpoint, options = {}) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: { ...apiHeaders(), ...(options.headers ?? {}) },
  });
  return response;
}

async function resolveSourceRepo() {
  for (const repo of SOURCE_CANDIDATES) {
    const res = await ghApi(`/repos/${repo}/commits/main`);
    if (res.ok) {
      const data = await res.json();
      return { repo, sha: data.sha };
    }
    if (res.status !== 404) {
      throw new Error(`Failed checking ${repo}: HTTP ${res.status}`);
    }
  }
  throw new Error(`None of ${SOURCE_CANDIDATES.join(", ")} could be fetched.`);
}

async function fetchRepoFile(repo, filePath, ref = "main") {
  const res = await ghApi(`/repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(ref)}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Failed fetching ${repo}/${filePath}@${ref}: HTTP ${res.status}`);
  }
  const data = await res.json();
  return Buffer.from(data.content, "base64").toString("utf8");
}

function buildGalleryTheme(rawJson, { flavor }, sourceRepo) {
  const src = JSON.parse(rawJson);
  const gallery = {
    version: src.version,
    id: src.id,
    name: src.name,
    appearance: src.appearance,
    author: FORK_OWNER,
    description: `Soothing pastel Catppuccin ${flavor} with Lavender accent (includes Latte light mode). All 56 flavor & accent themes: github.com/${sourceRepo}`,
    collection: src.collection,
    colors: src.colors,
    variants: src.variants,
    css: src.css,
  };
  return JSON.stringify(gallery, null, 2) + "\n";
}

async function findOpenPr(branch) {
  const res = await ghApi(
    `/repos/${UPSTREAM_REPO}/pulls?state=open&head=${encodeURIComponent(`${FORK_OWNER}:${branch}`)}`,
  );
  if (!res.ok) {
    throw new Error(`Failed listing open PRs for ${branch}: HTTP ${res.status}`);
  }
  const prs = await res.json();
  return prs[0] ?? null;
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
}

async function main() {
  const source = await resolveSourceRepo();
  const shortSha = source.sha.slice(0, 7);
  console.log(`Source: ${source.repo}@${shortSha}${dryRun ? " (dry run)" : ""}`);

  const updates = [];
  for (const theme of THEMES) {
    const filePath = `themes/${theme.id}.json`;
    const rawSource = await fetchRepoFile(source.repo, filePath, source.sha);
    if (!rawSource) {
      throw new Error(`Missing ${filePath} in ${source.repo}@${shortSha}`);
    }
    const desired = buildGalleryTheme(rawSource, theme, source.repo);
    const currentUpstream = await fetchRepoFile(UPSTREAM_REPO, filePath, "main");

    if (currentUpstream === desired) {
      console.log(`= ${theme.id}: up to date with ${UPSTREAM_REPO}`);
      continue;
    }

    const branch = `theme/${theme.id}`;
    const openPr = await findOpenPr(branch);
    if (openPr) {
      const prFile = await fetchRepoFile(FORK_REPO, filePath, openPr.head.sha);
      if (prFile === desired) {
        console.log(`= ${theme.id}: open PR #${openPr.number} already matches source`);
        continue;
      }
    }

    updates.push({ theme, filePath, branch, desired, openPr, isNew: currentUpstream === null });
  }

  if (updates.length === 0) {
    console.log("No theme updates needed.");
    return;
  }

  if (dryRun) {
    for (const u of updates) {
      const action = u.openPr ? `update PR #${u.openPr.number}` : "open new PR";
      console.log(`[dry-run] Would ${action} for ${u.filePath} on branch ${u.branch}`);
    }
    return;
  }

  const workDir = mkdtempSync(path.join(tmpdir(), "t3-themes-sync-"));
  try {
    git(workDir, [
      "clone",
      "--depth=1",
      "--branch",
      "main",
      `https://github.com/${UPSTREAM_REPO}.git`,
      ".",
    ]);
    git(workDir, ["config", "user.name", FORK_OWNER]);
    git(workDir, ["config", "user.email", `${FORK_OWNER}@users.noreply.github.com`]);
    const forkRemote = `https://x-access-token:${token}@github.com/${FORK_REPO}.git`;
    git(workDir, ["remote", "add", "fork", forkRemote]);

    for (const { theme, filePath, branch, desired, openPr, isNew } of updates) {
      git(workDir, ["checkout", "-B", branch, "origin/main"]);
      writeFileSync(path.join(workDir, filePath), desired, "utf8");
      git(workDir, ["add", filePath]);
      const commitTitle = isNew
        ? `theme: ${theme.id}`
        : `theme(${theme.id}): sync from ${source.repo}@${shortSha}`;
      git(workDir, ["commit", "-m", commitTitle]);
      git(workDir, ["push", "--force", "fork", `HEAD:refs/heads/${branch}`]);

      if (openPr) {
        console.log(`↻ ${theme.id}: updated open PR #${openPr.number} (${openPr.html_url})`);
        continue;
      }

      const title = isNew
        ? `theme: Catppuccin ${theme.flavor} (Lavender)`
        : `theme: update Catppuccin ${theme.flavor} (Lavender)`;
      const body = [
        `Syncs \`${filePath}\` from https://github.com/${source.repo}/commit/${source.sha}.`,
        "",
        `Full 56-theme Whiskers port: https://github.com/${source.repo}`,
      ].join("\n");

      const prRes = await ghApi(`/repos/${UPSTREAM_REPO}/pulls`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          head: `${FORK_OWNER}:${branch}`,
          base: "main",
          body,
        }),
      });
      if (!prRes.ok) {
        const text = await prRes.text();
        throw new Error(`Failed opening PR for ${theme.id}: HTTP ${prRes.status} ${text}`);
      }
      const created = await prRes.json();
      console.log(`+ ${theme.id}: opened PR #${created.number} (${created.html_url})`);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
