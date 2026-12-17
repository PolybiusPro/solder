import assert from "node:assert/strict";
import { test } from "node:test";
import { compileFactory, patchSource } from "../src/core/patcher.ts";

const patch = (find: string | RegExp, replace: string) => ({ module: "a.ts", find, replace });

test("string patches replace every occurrence", () => {
    const result = patchSource("x(1);x(1)", [patch("x(1)", "y(2)")]);
    assert.equal(result.source, "y(2);y(2)");
    assert.equal(result.applied.length, 1);
});

test("regex patches can use capture groups", () => {
    assert.equal(patchSource("f(a)", [patch(/f\((\w)\)/, "g($1)")]).source, "g(a)");
});

test("string replacements are taken literally", () => {
    assert.equal(patchSource("ab", [patch("b", "$&")]).source, "a$&");
});

test("a patch that matches nothing is not reported as applied", () => {
    const result = patchSource("abc", [patch("zzz", "y")]);
    assert.equal(result.source, "abc");
    assert.deepEqual(result.applied, []);
});

for (const [shape, source] of [
    ["function", "function(e,t){e.exports=t}"],
    ["arrow", "(e,t)=>{e.exports=t}"],
    ["single parameter arrow", "e=>{e.exports=1}"],
    ["method shorthand", "123(e,t){e.exports=t}"],
    ["quoted method shorthand", '"a/b"(e,t){e.exports=t}'],
]) {
    test(`compiles a ${shape} factory`, () => {
        const module = { exports: undefined as unknown };
        compileFactory(source)(module, 1);
        assert.equal(module.exports, 1);
    });
}
