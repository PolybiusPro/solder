import assert from "node:assert/strict";
import { test } from "node:test";
import { createSolder } from "../src/core/solder.ts";
import { resizeMemberList } from "../src/plugins/resizeMemberList.ts";

function running(dir = "ltr") {
    const handlers: Record<string, (event: any) => void> = {};
    const added: any[] = [];
    let changed = () => {};
    let frame: any = null;
    const make = () => ({
        textContent: "",
        parentNode: null as any,
        setAttribute() {},
        setPointerCapture() {},
        addEventListener: (type: string, handler: (event: any) => void) => void (handlers[type] = handler),
        remove() {
            this.parentNode = null;
        },
    });
    const root = { dir, append: (node: any) => void (added.push(node), (node.parentNode = root)) };
    const shown = () => Number(/rem,([\d.]+)rem/.exec(added[0].textContent)![1]) * 16;
    const doc = {
        createElement: make,
        documentElement: root,
        querySelector: () => frame && { closest: () => frame },
        defaultView: {
            getComputedStyle: (node: any) => (node === root ? { fontSize: "16px" } : { maxWidth: `${shown()}px` }),
            MutationObserver: class {
                constructor(callback: () => void) {
                    changed = callback;
                }
                observe() {}
                disconnect() {
                    changed = () => {};
                }
            },
        },
    } as unknown as Document;
    const saved: Record<string, string> = {};
    const storage = { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => void (saved[k] = v) };
    const solder: any = createSolder({
        map: null,
        plugins: [resizeMemberList(() => solder, () => doc)],
        storage,
        warn: assert.fail,
    });
    solder.startPlugins();
    const event = (more: object) => ({ button: 0, pointerId: 1, preventDefault() {}, stopPropagation() {}, ...more });
    return {
        solder,
        added,
        shown,
        fire: (type: string, more = {}) => handlers[type](event(more)),
        width: () => solder.option("ResizeMemberList", "width"),
        mount() {
            const children: any[] = [];
            const next = { children, append: (node: any) => void (children.push(node), (node.parentNode = next)) };
            frame = next;
            changed();
            return children;
        },
    };
}

test("dragging towards the chat widens the list, and letting go saves it", () => {
    const list = running();
    list.fire("pointerdown", { clientX: 800 });
    list.fire("pointermove", { clientX: 760 });
    assert.equal(list.shown(), 304);
    assert.equal(list.width(), 264, "not saved on every move");
    list.fire("lostpointercapture");
    assert.equal(list.width(), 304);
    list.fire("pointermove", { clientX: 500 });
    assert.equal(list.shown(), 304, "moves after the drag do nothing");
});

test("a drag stays in range, mirrors in right-to-left, and a plain click saves nothing", () => {
    const list = running("rtl");
    list.fire("pointerdown", { clientX: 0 });
    list.fire("lostpointercapture");
    assert.equal(list.width(), 264);
    for (const [x, expected] of [[40, 304], [5000, 480], [-5000, 160]]) {
        list.fire("pointerdown", { clientX: 0 });
        list.fire("pointermove", { clientX: x });
        list.fire("lostpointercapture");
        assert.equal(list.width(), expected);
        list.fire("dblclick");
        assert.equal(list.width(), 264);
    }
});

test("arrow keys resize and Enter resets", () => {
    const list = running();
    list.fire("keydown", { key: "ArrowLeft" });
    assert.equal(list.shown(), 276);
    list.fire("keydown", { key: "ArrowRight", shiftKey: true });
    assert.equal(list.shown(), 228);
    list.fire("keydown", { key: "Enter" });
    assert.equal(list.shown(), 264);
});

test("the handle follows the list when Fluxer redraws it, and goes when turned off", () => {
    const list = running();
    const [handle] = list.mount();
    assert.ok(handle);
    const second = list.mount();
    assert.equal(second[0], handle);
    list.solder.setEnabled("ResizeMemberList", false);
    assert.equal(handle.parentNode, null);
    assert.equal(list.added[0].parentNode, null);
});
