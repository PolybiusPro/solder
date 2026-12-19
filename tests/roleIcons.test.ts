import assert from "node:assert/strict";
import { test } from "node:test";

import { patchSource } from "../src/core/patcher.ts";
import type { Solder } from "../src/core/solder.ts";
import { animatedRoleIcons } from "../src/plugins/animatedRoleIcons.ts";

// Fluxer's compiled role icon editor, cut down to the two functions the patches touch.
const FIELD = `N=async e=>{let t;b.current+=1,r(null);let{format:a,animated:i}=await (0,cc.YY)(e);if(!(0,d3.ow)("role_icon",a))return void r(cS);if(i)return void r(cI);try{t=await (0,cy.x)(e)}catch{r(cC);return}k.push((0,k.modal)(()=>(0,s.jsx)(cm.sA,{assetType:cm.PW.ROLE_ICON,imageUrl:t,onCropComplete:async e=>{let t=++b.current;try{let a=await (0,cy.x)(await async function(e){let t=await createImageBitmap(e),{width:a,height:i}=t;return(t.close(),a>=cM&&i>=cM)?e:(0,dG.cz)(e,2*cM,cR)}(e));t===b.current&&A(a)}catch{t===b.current&&r(cC)}},onSkip:e.size<=cR?()=>A(t):void 0,"data-flx":"x"})))},C=async e=>{r(null);let t=++b.current;if(!e.id){g.current=!0,a({icon:null,unicodeEmoji:(0,cw.jq)(e).name});return}try{let a=await async function(e){let t=await fetch((0,cf.rS)((0,cu.j)({id:e,animated:!1,size:128})));if(!t.ok)throw Error(\`Emoji image request failed with status \${t.status}\`);let a=await (0,dG.cz)(await t.blob(),128,cR);return(0,cy.x)(a)}(e.id);t===b.current&&A(a)}catch{t===b.current&&r(cC)}}`;
const POLICY = `({role_icon:{upload:s,mimes:w(s),storeAs:d,animated:"never",maxBytes:262144},emoji:{upload:u,mimes:w(u)}})`;

const image = (bytes: number, type = "image/webp") => new Blob([new Uint8Array(bytes)], { type });

function setup({ selfHosted = true, side = 64, emoji = [] as Blob[] } = {}) {
    const scope: any = {};
    const toasts: any[] = [];
    const asked: string[] = [];
    const solder = {
        find: (path: string, name: string) =>
            path.endsWith("RuntimeConfig.ts")
                ? { isSelfHosted: () => selfHosted }
                : name === "createToast" && ((toast: any) => toasts.push(toast)),
    } as unknown as Solder;
    const plugin = animatedRoleIcons(() => solder, {
        scope,
        fetch: (async (url: string) => (asked.push(url), new Response(emoji.shift() ?? null))) as any,
        measure: async () => ({ width: side, height: side }),
    });

    const { source, applied } = patchSource(FIELD, plugin.patches!);
    assert.equal(applied.length, 2);
    const staged: string[] = [];
    const errors: string[] = [];
    let crops = 0;
    const names = {
        window: scope,
        b: { current: 0 },
        g: {},
        A: (icon: string) => staged.push(icon),
        r: (error: string | null) => error && errors.push(error),
        a() {},
        cS: "format",
        cI: "animated",
        cC: "load",
        cR: 262144,
        cM: 32,
        cc: { YY: async (file: any) => ({ format: "gif", animated: file.animated }) },
        d3: { ow: () => true },
        cy: { x: async (blob: any) => `still or file ${blob.size}` },
        k: { push: () => crops++, modal: (f: unknown) => f },
        dG: { cz: async () => image(1) },
        cf: { rS: (url: string) => `wrapped:${url}` },
        cu: { j: ({ id, animated, size }: any) => `${id}/${animated}/${size}` },
        fetch: async (url: string) => (asked.push(url), new Response(image(9))),
    };
    const make = new Function(...Object.keys(names), `let N,C;${source};return { file: N, emoji: C }`);
    return { plugin, scope, toasts, asked, staged, errors, crops: () => crops, editor: make(...Object.values(names)) };
}

const animated = (bytes: number) => Object.assign(image(bytes), { animated: true });

test("the policy patch adds GIF to role icons only", () => {
    const { source, applied } = patchSource(POLICY, animatedRoleIcons(() => ({}) as Solder).patches!);
    assert.equal(applied.length, 1);
    const policy = new Function("s", "u", "w", "d", `return ${source}`)(["png"], ["webp"], (x: unknown) => x, []);
    assert.deepEqual(policy.role_icon.upload, ["png", "gif"]);
    assert.deepEqual(policy.role_icon.mimes, ["png", "gif"]);
    assert.deepEqual(policy.emoji.upload, ["webp"]);
});

test("an animated file is used as it is, without the crop window", async () => {
    const t = setup();
    t.plugin.start!();
    await t.editor.file(animated(500));
    assert.deepEqual([t.staged, t.errors, t.crops()], [["still or file 500"], [], 0]);
});

test("a still file goes to the crop window as before", async () => {
    const t = setup();
    t.plugin.start!();
    await t.editor.file(image(500));
    assert.deepEqual([t.staged, t.crops()], [[], 1]);
});

test("an animated file the server would refuse for its size is explained, not used", async () => {
    for (const [side, bytes] of [[64, 262145], [2000, 500], [16, 500]]) {
        const t = setup({ side });
        t.plugin.start!();
        await t.editor.file(animated(bytes));
        assert.deepEqual([t.staged, t.crops(), t.toasts.length], [[], 0, 1]);
        assert.match(t.toasts[0].children, /256 KB/);
    }
});

test("an animated emoji keeps its animation", async () => {
    const t = setup({ emoji: [image(3)] });
    t.plugin.start!();
    await t.editor.emoji({ id: "7", animated: true });
    assert.deepEqual(t.asked, ["wrapped:7/true/128"]);
    assert.deepEqual(t.staged, ["data:image/webp;base64,AAAA"]);
});

test("an animated emoji too large for a role icon is asked for smaller", async () => {
    const t = setup({ emoji: [image(300_000), image(270_000), image(3)] });
    t.plugin.start!();
    await t.editor.emoji({ id: "7", animated: true });
    assert.deepEqual(t.asked, ["wrapped:7/true/128", "wrapped:7/true/96", "wrapped:7/true/64"]);
    assert.equal(t.staged.length, 1);
});

test("still emoji, fluxer.app and a stopped plugin all keep Fluxer's behaviour", async () => {
    const still = setup();
    still.plugin.start!();
    await still.editor.emoji({ id: "7", animated: false });
    assert.deepEqual([still.asked, still.staged], [["wrapped:7/false/128"], ["still or file 1"]]);

    const official = setup({ selfHosted: false });
    official.plugin.start!();
    const stopped = setup();
    stopped.plugin.start!();
    stopped.plugin.stop!();
    for (const t of [official, stopped]) {
        await t.editor.emoji({ id: "7", animated: true });
        await t.editor.file(animated(500));
        assert.deepEqual([t.asked, t.staged, t.errors], [["wrapped:7/false/128"], ["still or file 1"], ["animated"]]);
    }
});
