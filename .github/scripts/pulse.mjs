// Draws the past year of GitHub activity as a single line, plus one small dot
// for each visitor who left a mark. No dependencies.
//
// Open issues are the queue, whatever people call them. Every run reads all of
// them, so nothing is lost if runs overlap or fail. The workflow closes them once
// the new line is pushed. Label an issue "keep" to leave it alone.
import { readFile, writeFile } from "node:fs/promises";

const { GITHUB_TOKEN, GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_OWNER: login } = process.env;
const REST = process.env.GITHUB_API_URL ?? "https://api.github.com";
const API = process.env.GITHUB_GRAPHQL_URL ?? "https://api.github.com/graphql";

const WIDTH = 900;
const HEIGHT = 150;
const PAD = { top: 38, right: 16, bottom: 16, left: 2 };
const SMOOTHING_DAYS = 3;

const KEEP_LABEL = "keep";
const MARKS_FILE = ".github/marks.json";
const QUEUE_FILE = process.env.QUEUE_FILE ?? "queue.txt";
const MARK_RADIUS = 1.7;
const MARK_GAP = 5;

const THEMES = {
  dark: { line: "#8b949e", accent: "#82a9fe" },
  light: { line: "#8c959f", accent: "#226bc6" },
};

async function fetchDays() {
  const res = await fetch(API, {
    method: "POST",
    headers: {
      authorization: `bearer ${GITHUB_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      query: `query ($login: String!) {
        user(login: $login) {
          contributionsCollection {
            contributionCalendar { weeks { contributionDays { date contributionCount } } }
          }
        }
      }`,
      variables: { login },
    }),
  });
  if (!res.ok) throw new Error(`GitHub API returned ${res.status}`);
  const { data, errors } = await res.json();
  if (errors?.length) throw new Error(errors.map((e) => e.message).join("; "));
  if (!data?.user) throw new Error(`No GitHub user found for "${login}"`);
  return data.user.contributionsCollection.contributionCalendar.weeks.flatMap(
    (week) => week.contributionDays,
  );
}

async function fetchQueue() {
  const issues = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`${REST}/repos/${repo}/issues?state=open&sort=created&direction=asc&per_page=100&page=${page}`, {
      headers: { authorization: `bearer ${GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub API returned ${res.status} for issues`);
    const batch = await res.json();
    issues.push(...batch);
    if (batch.length < 100) break;
  }
  return issues.filter((i) => !i.pull_request && i.user && !i.labels.some((l) => l.name === KEEP_LABEL));
}

// One dot per person. Coming back moves it to the new date.
// Dots older than the line have drifted off the left edge, so they go.
function mergeMarks(marks, queue, firstDay) {
  const byUser = new Map(marks.map((m) => [m.user, m.date]));
  for (const issue of queue) byUser.set(issue.user.login, issue.created_at.slice(0, 10));
  return [...byUser]
    .map(([user, date]) => ({ user, date }))
    .filter((m) => m.date >= firstDay)
    .sort((a, b) => a.date.localeCompare(b.date) || a.user.localeCompare(b.user));
}

// Each dot sits on the line at its date. When a spot is taken it floats above.
function placeMarks(marks, days, points) {
  const taken = [{ x: points.at(-1)[0], y: points.at(-1)[1], gap: 9 }];
  const index = new Map(days.map((d, i) => [d.date, i]));
  return marks.flatMap(({ date }) => {
    const i = index.get(date) ?? days.length - 1;
    const [x, lineY] = points[i];
    for (let y = lineY; y > MARK_RADIUS; y -= MARK_GAP) {
      if (taken.some((t) => Math.hypot(t.x - x, t.y - y) < t.gap)) continue;
      taken.push({ x, y, gap: MARK_GAP });
      return { x, y, at: i / (days.length - 1) };
    }
    return [];
  });
}

// Square root keeps one huge day from flattening the rest of the year.
function smooth(counts) {
  const reach = SMOOTHING_DAYS * 3;
  return counts.map((_, i) => {
    let sum = 0;
    let weight = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(counts.length - 1, i + reach); j++) {
      const w = Math.exp(-((j - i) ** 2) / (2 * SMOOTHING_DAYS ** 2));
      sum += w * Math.sqrt(counts[j]);
      weight += w;
    }
    return sum / weight;
  });
}

function render(days, marks, { line, accent }) {
  const values = smooth(days.map((d) => d.contributionCount));
  const peak = Math.max(...values) || 1;
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const points = values.map((v, i) => [
    Number((PAD.left + (i / (values.length - 1)) * innerW).toFixed(1)),
    Number((PAD.top + (1 - v / peak) * innerH).toFixed(1)),
  ]);
  const [x, y] = points.at(-1);
  const dots = placeMarks(marks, days, points)
    .map((m) => `<circle class="mark" style="animation-delay:${(2.9 + m.at * 0.9).toFixed(2)}s" cx="${m.x}" cy="${m.y.toFixed(1)}" r="${MARK_RADIUS}" fill-opacity="${(0.25 + 0.75 * m.at).toFixed(2)}"/>`)
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="GitHub activity over the past year">
<style>
@media (prefers-reduced-motion: no-preference) {
  .line { stroke-dasharray: 1 1; animation: draw 3.2s cubic-bezier(.45, 0, .15, 1) both }
  .mark { animation: appear .6s ease-out both }
  .dot { animation: appear .6s 2.9s ease-out both }
  .halo { animation: breathe 5s 3.2s ease-in-out infinite both }
}
@keyframes draw { from { stroke-dashoffset: 1 } to { stroke-dashoffset: 0 } }
@keyframes appear { from { opacity: 0 } }
@keyframes breathe { 0%, 100% { opacity: 0 } 50% { opacity: 1 } }
</style>
<defs>
<linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="0" x2="${WIDTH}" y1="0" y2="0">
<stop stop-color="${line}" stop-opacity="0"/>
<stop offset=".12" stop-color="${line}" stop-opacity=".55"/>
<stop offset=".7" stop-color="${line}"/>
<stop offset="1" stop-color="${accent}"/>
</linearGradient>
<radialGradient id="glow"><stop stop-color="${accent}" stop-opacity=".5"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
</defs>
<path class="line" pathLength="1" d="M${points.map((p) => p.join(" ")).join("L")}" fill="none" stroke="url(#fade)" stroke-width="1.5" stroke-linejoin="round"/>
<g fill="${accent}">${dots}</g>
<circle class="halo" cx="${x}" cy="${y}" r="14" fill="url(#glow)"/>
<circle class="dot" cx="${x}" cy="${y}" r="3" fill="${accent}"/>
</svg>
`;
}

// The README links to this repo's new-issue page. Fill in the address once.
async function linkReadme() {
  const readme = await readFile("README.md", "utf8");
  const linked = readme.replaceAll("github.com/OWNER/REPO/", `github.com/${repo}/`);
  if (linked !== readme) await writeFile("README.md", linked);
}

const [days, queue] = await Promise.all([fetchDays(), fetchQueue()]);
const saved = JSON.parse(await readFile(MARKS_FILE, "utf8").catch(() => "[]"));
const marks = mergeMarks(saved, queue, days[0].date);

for (const [name, theme] of Object.entries(THEMES)) {
  await writeFile(`pulse-${name}.svg`, render(days, marks, theme));
}
await writeFile(MARKS_FILE, JSON.stringify(marks, null, 2) + "\n");
await writeFile(QUEUE_FILE, queue.map((i) => i.number + "\n").join(""));
await linkReadme();

const total = days.reduce((sum, d) => sum + d.contributionCount, 0);
console.log(`Drew ${days.length} days, ${total} contributions, ${marks.length} marks (${queue.length} new).`);
