import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { PAGES, pageFor } from "../src/pages.js";

test("every page of the site is there, links only to things that exist, and has no inline code", () => {
  assert.equal(PAGES.size, 7);
  for (const path of PAGES) {
    const { html, tag } = pageFor(path);
    assert.equal(pageFor(path === "/" ? "/" : path + "/").tag, tag);
    assert.equal(html.match(/<h1>/g).length, 1, path);
    for (const [, href] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) assert.ok(PAGES.has(href) || existsSync("public" + href), `${path} links to ${href}`);
    for (const [, set] of html.matchAll(/srcset="([^"]*)"/g)) for (const one of set.split(", ")) assert.ok(existsSync("public" + one.split(" ")[0]), one);
    assert.ok(!/<style|style="|\son[a-z]+="|\u2014/.test(html), path);
  }
  assert.equal(pageFor("/p/abcdefgh"), null);
});
