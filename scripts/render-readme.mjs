import { readFileSync, writeFileSync } from "node:fs";
import { END, resultsBlock, START } from "./results-block.mjs";
const text = readFileSync("README.md", "utf8");
const [from, to] = [text.indexOf(START), text.indexOf(END)];
if (from < 0 || to < from) throw new Error("README.md has no results markers");
writeFileSync("README.md", text.slice(0, from) + (await resultsBlock()) + text.slice(to + END.length));
