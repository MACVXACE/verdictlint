import benchmarks from "../results/benchmarks.json" with { type: "json" };
import census from "../results/census.json" with { type: "json" };
import { analyze, applyFix, RULES, toSarif, type Finding, type Fix, type Report } from "../src/index.ts";
import { EXAMPLES } from "./examples.ts";

const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
};
type Child = Node | string;
function el(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}
/** Turns `code` spans into elements. All text goes through text nodes. */
const rich = (s: string): Child[] => s.split(/(`[^`]*`)/).filter((p) => p !== "").map((p) => (/^`.*`$/s.test(p) ? el("code", {}, p.slice(1, -1)) : p));

const source = $<HTMLTextAreaElement>("source");
const backdrop = $("backdrop");
const required = $<HTMLInputElement>("required");
let report: Report | null = null;
let active = -1;

function paint(): void {
  const hits = new Map<number, boolean>();
  report?.findings.forEach((f, i) => { hits.set(f.line, (hits.get(f.line) ?? false) || i === active); });
  backdrop.replaceChildren(...source.value.split("\n").map((l, i) => {
    const hit = hits.get(i + 1);
    return el("span", hit === undefined ? {} : { class: hit ? "active" : "hit" }, l || " ");
  }));
  backdrop.scrollTop = source.scrollTop;
  backdrop.scrollLeft = source.scrollLeft;
}

function reveal(index: number, line: number): void {
  active = index;
  source.scrollTop = Math.max(0, (line - 6) * 20);
  paint();
}

/** The signs come from the style sheet, so that a copied line is only the line. */
const diff = (fix: Fix): HTMLElement => el("div", { class: "diff" }, ...fix.changes.flatMap(({ line, remove, add }) => [
  el("p", {}, remove.length === 0 ? `Insert after line ${line - 1}` : remove.length === 1 ? `Replace line ${line}` : `Replace lines ${line} to ${line + remove.length - 1}`),
  el("pre", {}, ...remove.map((l) => el("del", {}, l)), ...add.map((l) => el("ins", {}, l))),
]));

function item(f: Finding, i: number): HTMLElement {
  const line = el("button", { type: "button" }, `line ${f.line}`);
  line.addEventListener("click", () => { reveal(i, f.line); });
  const li = el("li", {},
    el("h3", {}, el("span", { class: `level ${f.severity}` }, f.severity), el("span", {}, `${f.rule} ${RULES.find((r) => r.id === f.rule)?.name ?? ""}`), line),
    el("p", {}, ...rich(f.message)),
    el("ol", { class: "trace" }, ...f.trace.map((t) => el("li", {}, ...rich(t)))));
  const { fix } = f;
  li.append(el("p", {}, el("strong", {}, "Fix: "), ...rich(fix?.description ?? RULES.find((r) => r.id === f.rule)?.help ?? "")));
  if (fix) {
    const apply = el("button", { type: "button" }, "Apply fix");
    apply.addEventListener("click", () => {
      if (fix.requires !== null) required.value = [required.value, fix.requires].join(", ");
      source.value = applyFix(source.value, fix);
      update();
    });
    const copy = el("button", { type: "button" }, "Copy lines");
    copy.addEventListener("click", () => {
      void navigator.clipboard.writeText(fix.changes.map((c) => c.add.join("\n")).join("\n")).then(() => { copy.textContent = "Copied"; }, () => { copy.textContent = "Select the lines to copy them"; });
    });
    li.append(diff(fix), el("p", { class: "actions" }, apply, copy), el("p", { class: "note" }, "Checked: the changed file was scanned again, this finding is gone and there is no new one."));
  }
  return li;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function update(): void {
  const checks = required.value.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const text = source.value;
  active = -1;
  report = analyze([{ path: "workflow.yml", text }], checks.length > 0 ? { required: checks } : {});
  const { findings, errors, coverage: c } = report;
  const list = $("findings");
  const count = (severity: string) => findings.filter((f) => f.severity === severity).length;
  if (text.trim() === "") {
    $("status").textContent = "Nothing to check";
    list.replaceChildren(el("li", { class: "empty" }, "Paste a workflow, open a file or pick an example."));
  } else if (errors[0]) {
    $("status").textContent = "Not checked";
    list.replaceChildren(el("li", { class: "empty" }, `${errors[0].line === null ? "" : `Line ${errors[0].line}: `}${errors[0].message.replace(/`/g, "")}`));
  } else {
    $("status").textContent = findings.length === 0 ? "No findings" : [plural(count("error"), "error"), plural(count("warning"), "warning")].filter((s) => !s.startsWith("0 ")).join(", ");
    list.replaceChildren(...(findings.length > 0 ? findings.map(item) : [el("li", { class: "empty" }, c.verdictCommands === 0
      ? "No test, lint or build command was recognised in this file, so there was nothing to decide."
      : "Every recognised command that was decided fails its step when it fails.")]));
  }
  const gaps = [...report.residual.map((r) => el("li", {}, `Line ${r.line}: `, ...rich(r.reason))),
    ...(c.unmatchedRequired.length > 0 ? [el("li", {}, `Required checks not found among this file's pull request jobs: ${c.unmatchedRequired.join(", ")}`)] : [])];
  $("coverage").replaceChildren(
    `Inspected ${plural(c.jobs, "job")} and ${plural(c.scripts, "script")}. ${plural(c.verdictCommands, "test, lint or build command")}: ${c.reachesStep} fail the step, ${c.handled} read by the script, ${c.masked} masked, ${c.undecided} undecided.`,
    ...(gaps.length > 0 ? [el("ul", {}, ...gaps)] : []));
  $<HTMLButtonElement>("sarif").disabled = errors.length > 0;
  paint();
}

function show(text: string, checks: string, name: string | null): void {
  source.value = text;
  required.value = checks;
  for (const b of $("examples").children) b.setAttribute("aria-pressed", String(b.textContent === name));
  update();
  source.scrollTop = 0;
}

const editor = source.parentElement;
let timer = 0;
source.addEventListener("input", () => { paint(); clearTimeout(timer); timer = window.setTimeout(update, 150); });
source.addEventListener("scroll", () => { backdrop.scrollTop = source.scrollTop; backdrop.scrollLeft = source.scrollLeft; });
required.addEventListener("input", update);
const open = async (file: File | undefined) => { if (file) show((await file.text()).replace(/\r\n/g, "\n"), required.value, null); };
$<HTMLInputElement>("file").addEventListener("change", (e) => { void open((e.target as HTMLInputElement).files?.[0]); });
editor?.addEventListener("dragover", (e) => { e.preventDefault(); });
editor?.addEventListener("drop", (e) => { e.preventDefault(); void open(e.dataTransfer?.files[0]); });
$("sarif").addEventListener("click", () => {
  if (!report) return;
  const url = URL.createObjectURL(new Blob([toSarif(report)], { type: "application/sarif+json" }));
  el("a", { href: url, download: "verdictlint.sarif" }).click();
  URL.revokeObjectURL(url);
});
$("examples").append(...EXAMPLES.map((x) => {
  const b = el("button", { type: "button", "aria-pressed": "false" }, x.name);
  b.addEventListener("click", () => { show(x.text, x.required, x.name); });
  return b;
}));

// Census. Every number below comes from results/*.json.
const num = (n: number) => n.toLocaleString("en-US");
const row = (tag: string, cells: Child[]) => el("tr", {}, ...cells.map((c, i) => el(i === 0 ? "th" : tag, i === 0 ? { scope: tag === "th" ? "col" : "row" } : { class: "n" }, c)));
const table = (caption: string, head: string[], rows: Child[][]) => el("div", { class: "scroll" }, el("table", {}, el("caption", {}, caption), el("thead", {}, row("th", head)), el("tbody", {}, ...rows.map((r) => row("td", r)))));
const strata = [census.popular, census.mid, census.all];
const heads = ["Over 5,000 stars", "100 to 1,000 stars", "Both"];
const r = census.review;
const share = (n: number, t: { reviewed: number }) => `${n} of ${t.reviewed} (${(Math.round((1000 * n) / t.reviewed) / 10).toString()}%)`;
type RuleId = keyof typeof census.all.rules;

$("census-body").append(
  el("p", {}, `We ran the tool on ${num(census.all.files)} workflow files from ${num(census.all.withWorkflows)} public repositories on ${census.date}. ${num(census.all.withErrorFinding)} of them (${census.all.withErrorFindingPct}%) had at least one command whose failure leaves a step or gate green by accident.`),
  table("Repositories with at least one finding", ["", ...heads], [
    ["Repositories with workflows", ...strata.map((s) => num(s.withWorkflows))],
    ["Any error-level finding", ...strata.map((s) => `${num(s.withErrorFinding)} (${s.withErrorFindingPct}%)`)],
    ...RULES.filter((r) => r.id !== "VL205").map((r) => [`${r.id} ${r.name}`, ...strata.map((s) => num(s.rules[r.id as RuleId].repositories))]),
  ]),
  el("h3", {}, "Required checks that cannot block"),
  el("p", {}, `${num(census.all.gates.withMatchedJobs)} of these repositories publish required checks that match a job in their pull request workflows. In ${num(census.all.gates.withHole)} of them (${census.all.gates.withHolePct}%), at least one upstream job can fail while every required check stays green or skipped.`),
  el("h3", {}, "Is it right?"),
  el("p", {}, el("strong", {}, `In ${num(r.holdoutRepositories)} repositories the rules had never seen, ${share(r.holdout.errors.worthFixing, r.holdout.errors)} errors were worth fixing`), `, and ${share(r.holdout.errors.correct, r.holdout.errors)} were correct.`),
  el("p", {}, "An early version reported every lost exit status as an error. Many of those were builds, where a later command fails anyway. They are now warnings."),
  table("Findings reviewed one by one", ["", "Correct", "Worth fixing"], [
    [`Errors in ${num(r.holdoutRepositories)} new repositories`, r.holdout.errors] as const,
    [`Errors before the split, ${num(r.unseenRepositories)} repositories`, r.unseen.before] as const,
    ["Errors after it, same repositories (tuned on them)", r.unseen.errors] as const,
  ].map(([label, t]) => [label, share(t.correct, t), share(t.worthFixing, t)])),
  el("p", {}, `Expect the first row. The split was designed on the other sample, so its last row is too good. The new repositories were fetched after the rules had been committed. A text search for piped test commands would have reported ${num(census.all.piped.total)} places in the main sample, of which ${num(census.all.piped.masked)} really lose the exit status.`),
  el("h3", {}, "How it was done, and what it does not show"),
  el("ul", {}, ...[
    "The sample is taken from GitHub search in ten languages, by stars. It is not a random sample of all repositories, and private repositories may differ.",
    "Repositories used for the first round of tuning were left out. False positives found in this sample were fixed before the final count, which is why precision was measured on repositories fetched later.",
    "The findings were reviewed by the AI assistant that helped build the tool, not by the maintainers of the repositories. Some may be intended.",
    "A finding shows that a failure would be hidden. It does not show that one has been.",
    "Only totals are published. Repository names are not.",
    `Typical analysis time is ${benchmarks.engine.typical.median_ms} ms per file on an ${benchmarks.machine} (${benchmarks.date}).`,
  ].map((t) => el("li", {}, t))),
);

const first = EXAMPLES[0];
if (first) show(first.text, first.required, first.name);
