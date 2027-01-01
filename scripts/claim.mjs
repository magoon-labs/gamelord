#!/usr/bin/env node
// Claim GitHub issues so parallel agents don't work on the same one.
//
// Usage: node scripts/claim.mjs <command> [--as NAME]
//   next           Pick and claim the next available ready-for-agent issue.
//   take <issue>   Claim a specific issue. Run it again to renew your claim.
//   release <issue> [--force]   Drop your claim (--force drops anyone's).
//   list           Show every claim.
//   --as           Who is claiming (default: T3CODE_THREAD_ID).
//
// Exit codes: 0 done, 1 error, 3 issue unavailable or nothing to pick.
//
// How it works: a claim is a commit at refs/claims/<issue> on origin. Each push
// names the value it expects to replace (--force-with-lease), so when two agents
// race, the remote accepts exactly one. The refs aren't branches, so they don't
// trigger CI or deployments. The commits are public: put nothing private in --as.

import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const CLAIM_HOURS = 4;
const MAX_LIVE_CLAIMS = 3;
const UNAVAILABLE = 3;
// Anyone can open an issue here, and its text becomes an agent's instructions.
const TRUSTED_AUTHORS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const run = (command, args, input) =>
  execFileSync(command, args, { encoding: "utf8", input, maxBuffer: 2 ** 26 }).trim();
const git = (...args) => run("git", args);
const refFor = (issue) => `refs/claims/${issue}`;

function readClaims() {
  git("fetch", "--quiet", "--prune", "--no-tags", "origin", "+refs/claims/*:refs/claims/*");
  const format =
    "%(refname:lstrip=2)%09%(objectname)%09%(committerdate:unix)%09%(contents:subject)";
  const lines = git("for-each-ref", `--format=${format}`, "refs/claims/").split("\n");
  return new Map(
    lines.filter(Boolean).map((line) => {
      const [issue, sha, seconds, owner] = line.split("\t");
      const expires = new Date((Number(seconds) + CLAIM_HOURS * 3600) * 1000);
      return [Number(issue), { expires, live: expires > new Date(), owner, sha }];
    }),
  );
}

/** Returns false if another agent changed the claim first. */
function replaceClaim(issue, expectedSha, newSha) {
  const lease = `--force-with-lease=${refFor(issue)}:${expectedSha}`;
  const push = spawnSync(
    "git",
    ["push", "--quiet", "--no-verify", lease, "origin", `${newSha}:${refFor(issue)}`],
    { encoding: "utf8" },
  );
  if (push.status === 0) {
    return true;
  }
  if ((readClaims().get(issue)?.sha ?? "") !== expectedSha) {
    return false;
  }
  throw new Error(`Could not update the claim on #${issue}:\n${push.stderr}`);
}

function take(issue, owner, claims) {
  const current = claims.get(issue);
  if (current?.live && current.owner !== owner) {
    return false;
  }
  const emptyTree = run("git", ["hash-object", "-t", "tree", "-w", "--stdin"], "");
  // The random ID keeps two claims made in the same second from being one commit.
  const commit = git("commit-tree", emptyTree, "-m", owner, "-m", randomUUID());
  return replaceClaim(issue, current?.sha ?? "", commit);
}

function issuesWithOpenPullRequests() {
  const fields = ["--json", "number,closingIssuesReferences"];
  const pulls = JSON.parse(run("gh", ["pr", "list", "--limit", "500", ...fields]));
  return new Map(
    pulls.flatMap((pull) =>
      pull.closingIssuesReferences.map(({ number }) => [number, pull.number]),
    ),
  );
}

function readyIssues() {
  const query = "repos/{owner}/{repo}/issues?labels=ready-for-agent&state=open&per_page=100";
  const isBug = (issue) => issue.labels.some(({ name }) => name === "bug");
  return JSON.parse(run("gh", ["api", "--paginate", "--slurp", query]))
    .flat()
    .filter(
      (issue) =>
        !issue.pull_request &&
        issue.assignees.length === 0 &&
        !issue.issue_dependencies_summary?.blocked_by &&
        TRUSTED_AUTHORS.has(issue.author_association),
    )
    .toSorted((a, b) => isBug(b) - isBug(a) || a.number - b.number);
}

function next(owner) {
  const claims = readClaims();
  const live = [...claims].filter(([, claim]) => claim.live);
  const mine = live.find(([, claim]) => claim.owner === owner);
  if (mine) {
    return unavailable(`You already hold #${mine[0]}. Finish or release it first.`);
  }
  if (live.length >= MAX_LIVE_CLAIMS) {
    return unavailable(`${live.length} issues are already claimed (limit ${MAX_LIVE_CLAIMS}).`);
  }
  const pulls = issuesWithOpenPullRequests();
  for (const issue of readyIssues()) {
    if (!pulls.has(issue.number) && take(issue.number, owner, claims)) {
      console.log(
        `Claimed #${issue.number} for ${CLAIM_HOURS}h: ${issue.title}\n${issue.html_url}`,
      );
      return;
    }
  }
  unavailable("No ready-for-agent issue is free.");
}

function unavailable(message) {
  console.log(message);
  process.exitCode = UNAVAILABLE;
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { as: { type: "string" }, force: { type: "boolean" } },
  });
  const [command, argument] = positionals;

  if (command === "list") {
    const claims = [...readClaims()];
    for (const [issue, { expires, live, owner }] of claims) {
      console.log(`#${issue}\t${live ? "until" : "expired"} ${expires.toLocaleString()}\t${owner}`);
    }
    return claims.length === 0 ? console.log("No claims.") : undefined;
  }

  const owner = (values.as ?? process.env.T3CODE_THREAD_ID ?? "").trim();
  if (!owner || /[\t\n]/.test(owner)) {
    throw new Error("Say who is claiming with --as NAME.");
  }
  if (command === "next") {
    return next(owner);
  }

  const issue = Number(argument?.replace("#", ""));
  if (!["release", "take"].includes(command) || !Number.isInteger(issue) || issue < 1) {
    throw new Error("Usage: claim.mjs next | take <issue> | release <issue> | list [--as NAME]");
  }
  const claims = readClaims();
  const current = claims.get(issue);

  if (command === "release") {
    if (!current) {
      return console.log(`#${issue} isn't claimed.`);
    }
    if (current.owner !== owner && !values.force) {
      return unavailable(`#${issue} is claimed by ${current.owner}, not you.`);
    }
    return replaceClaim(issue, current.sha, "")
      ? console.log(`Released #${issue}.`)
      : unavailable(`#${issue} was claimed by someone else in the meantime.`);
  }

  const pull = issuesWithOpenPullRequests().get(issue);
  if (pull) {
    return unavailable(`#${issue} already has an open pull request: #${pull}.`);
  }
  return take(issue, owner, claims)
    ? console.log(`Claimed #${issue} for ${CLAIM_HOURS}h.`)
    : unavailable(`#${issue} is claimed by ${readClaims().get(issue)?.owner ?? "another agent"}.`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
