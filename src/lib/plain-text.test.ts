/**
 * Names and other typed text must never become real HTML. React escapes
 * everything it draws; these tests guard the places that don't go through
 * React: Leaflet's tooltips and icons, and the approval email.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApprovalEmail } from "./approval-email.ts";
import { plainText } from "./plain-text.ts";

const NASTY = ["<img src=x onerror=alert(1)>", '"><script>alert(1)</script>', "Tom & Jerry's <b>Kopi</b>"];

/** Just enough of a page: text goes in as text, and any use of HTML fails the test. */
class FakeElement {
  tag: string;
  text = "";
  constructor(tag: string) {
    this.tag = tag;
  }
  set textContent(value: string) {
    this.text = value;
  }
  set innerHTML(_: string) {
    throw new Error("innerHTML was used");
  }
  insertAdjacentHTML() {
    throw new Error("insertAdjacentHTML was used");
  }
}

test("plainText: a nasty name is kept letter for letter as text, never as HTML", (t) => {
  const page = globalThis as { document?: unknown };
  const before = page.document;
  t.after(() => {
    page.document = before;
  });
  page.document = { createElement: (tag: string) => new FakeElement(tag) };
  for (const name of NASTY) {
    const el = plainText(name) as unknown as FakeElement;
    assert.equal(el.tag, "span");
    assert.equal(el.text, name);
  }
});

test("approval email: nasty names come out escaped, with no new tags", () => {
  const tags = (html: string) => (html.match(/<[a-z!/][^>]*>/gi) ?? []).length;
  for (const kind of ["merchant", "rider"] as const) {
    const build = (name: string) => buildApprovalEmail(kind, { name, businessName: name, partnerUrl: "https://example.com/welcome" }).html;
    const normal = tags(build("Sample"));
    for (const name of NASTY) {
      const html = build(name);
      assert.equal(tags(html), normal, `${kind}: ${name}`);
      assert.doesNotMatch(html, /<(img|script|b)\b/i);
    }
  }
  const { html } = buildApprovalEmail("merchant", { name: "A", businessName: NASTY[1], partnerUrl: "https://example.com/welcome" });
  assert.ok(html.includes("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
});

// ---- Nobody adds a new unsafe place ----------------------------------------

const SRC = fileURLToPath(new URL("..", import.meta.url));
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|(?<![:"'`\w\\])\/\/[^\n]*/g, "");
const FILES = walk(SRC).map((path) => ({ rel: relative(SRC, path).replace(/\\/g, "/"), code: withoutComments(readFileSync(path, "utf8")) }));

const RAW_HTML = /\b(innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|createContextualFragment|srcDoc)\b|document\.write/;

/** Tooltip and pop-up calls whose text is neither plainText(…) nor an element made in the same file. */
function unsafeTooltips(code: string): string[] {
  return [...code.matchAll(/\.(?:bindTooltip|bindPopup|openTooltip|openPopup|setTooltipContent|setPopupContent|setContent)\(\s*([^\s,)(]*\(?)/g)]
    .map((m) => m[1])
    .filter((arg) => arg !== "" && arg !== "plainText(" && !code.includes(`const ${arg} = document.createElement(`));
}

test("no file puts raw HTML into the page", () => {
  for (const { rel, code } of FILES) assert.doesNotMatch(code, RAW_HTML, rel);
});

test("every Leaflet tooltip and pop-up gets plain text", () => {
  for (const { rel, code } of FILES) assert.deepEqual(unsafeTooltips(code), [], rel);
  const map = FILES.find((f) => f.rel === "components/tracking/LeafletMap.tsx")!;
  assert.match(map.code, /mk\.bindTooltip\(plainText\(m\.label\)\)/);
});

test("HTML map icons exist only in files checked to use fixed pictures, never names", () => {
  // demo-map/MapStage.tsx is on feat/demo-map-studio and was checked too.
  const checked = ["components/tracking/LeafletMap.tsx", "components/demo-map/MapStage.tsx"];
  for (const { rel, code } of FILES) if (code.includes("divIcon(")) assert.ok(checked.includes(rel), `${rel}: check this icon's html, then add it here`);
});

test("the scan catches the old bug and its cousins", () => {
  assert.deepEqual(unsafeTooltips("mk.bindTooltip(m.label);"), ["m.label"]);
  assert.deepEqual(unsafeTooltips("mk.bindPopup(`<b>${name}</b>`)"), ["`<b>${name}</b>`"]);
  assert.deepEqual(unsafeTooltips("mk.bindTooltip(plainText(m.label))"), []);
  assert.match("el.innerHTML = name", RAW_HTML);
});
