// Draws the past year of GitHub activity as a single line.
// Writes pulse-dark.svg and pulse-light.svg to the repo root. No dependencies.
import { writeFile } from "node:fs/promises";

const { GITHUB_TOKEN, GITHUB_REPOSITORY_OWNER: login } = process.env;
const API = process.env.GITHUB_GRAPHQL_URL ?? "https://api.github.com/graphql";

const WIDTH = 900;
const HEIGHT = 130;
const PAD = { top: 16, right: 16, bottom: 16, left: 2 };
const SMOOTHING_DAYS = 3;

const THEMES = {
  dark: { line: "#8b949e", accent: "#82a9fe" },
  light: { line: "#8c959f", accent: "#226bc6" },
};

async function fetchDailyCounts() {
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
            contributionCalendar { weeks { contributionDays { contributionCount } } }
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
    (week) => week.contributionDays.map((day) => day.contributionCount),
  );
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

function render(counts, { line, accent }) {
  const values = smooth(counts);
  const peak = Math.max(...values) || 1;
  const innerW = WIDTH - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const points = values.map((v, i) => [
    (PAD.left + (i / (values.length - 1)) * innerW).toFixed(1),
    (PAD.top + (1 - v / peak) * innerH).toFixed(1),
  ]);
  const [x, y] = points.at(-1);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="GitHub activity over the past year">
<style>
@media (prefers-reduced-motion: no-preference) {
  .line { stroke-dasharray: 1 1; animation: draw 3.2s cubic-bezier(.45, 0, .15, 1) both }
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
<circle class="halo" cx="${x}" cy="${y}" r="14" fill="url(#glow)"/>
<circle class="dot" cx="${x}" cy="${y}" r="3" fill="${accent}"/>
</svg>
`;
}

const counts = await fetchDailyCounts();
for (const [name, theme] of Object.entries(THEMES)) {
  await writeFile(`pulse-${name}.svg`, render(counts, theme));
}
console.log(`Drew ${counts.length} days, ${counts.reduce((a, b) => a + b, 0)} contributions.`);
