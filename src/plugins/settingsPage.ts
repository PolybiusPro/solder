// SPDX-License-Identifier: GPL-3.0-or-later

import type { Solder } from "../core/solder.ts";
import type { OptionDef, Plugin } from "../core/types.ts";
import { describeUpdate, type Updates } from "./updater.ts";

const UTILS = "fluxer_app/src/features/user/components/settings_utils";
const REACT = "npm/react/cjs/react.production.js";
const TAB = "solder";

const FIELD = {
    background: "var(--background-tertiary)",
    color: "var(--text-primary)",
    border: "1px solid var(--border-color)",
    borderRadius: "6px",
    padding: "8px 10px",
    font: "inherit",
};
const BUTTON = { ...FIELD, cursor: "pointer" };
const CSS = `#solder-config::backdrop{background:rgba(0,0,0,.65)}
#solder-config{margin:auto;background:var(--background-secondary);color:var(--text-primary);border:1px solid var(--border-color);border-radius:10px;padding:24px;width:min(460px,90vw)}`;

export function settingsPage(getSolder: () => Solder, updates: Updates, reload = () => location.reload()): Plugin {
    // Fluxer's own React, so that hooks and elements work inside its tree.
    const react = () => getSolder().find(REACT);
    const h = (...args: unknown[]) => react().createElement(...args);

    function Icon(props: { className?: string; size?: number | string }) {
        const size = props.size ?? "1em";
        return h(
            "svg",
            { viewBox: "0 0 24 24", width: size, height: size, className: props.className, fill: "currentColor", "aria-hidden": true },
            h("path", { d: "M14 2l8 8-3 1-7 7-6-6 7-7z M7 15l2 2-6 5-1-1z" }),
        );
    }

    function Switch({ on, label, toggle }: { on: boolean; label: string; toggle(): void }) {
        return h(
            "button",
            {
                type: "button",
                role: "switch",
                "aria-checked": on,
                "aria-label": label,
                onClick: toggle,
                style: {
                    flex: "none",
                    width: "40px",
                    height: "22px",
                    padding: "3px",
                    border: "none",
                    borderRadius: "11px",
                    cursor: "pointer",
                    background: on ? "var(--brand-primary)" : "var(--background-tertiary)",
                },
            },
            h("span", {
                style: {
                    display: "block",
                    width: "16px",
                    height: "16px",
                    borderRadius: "8px",
                    background: "#fff",
                    transform: on ? "translateX(18px)" : "none",
                    transition: "transform .12s",
                },
            }),
        );
    }

    function Card({ plugin, redraw, configure }: { plugin: Plugin; redraw(): void; configure(name: string): void }) {
        const solder = getSolder();
        const on = solder.isEnabled(plugin.name);
        return h(
            "div",
            {
                style: {
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    padding: "12px",
                    borderRadius: "8px",
                    border: "1px solid var(--border-color)",
                    background: "var(--background-secondary-alt)",
                },
            },
            h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: "8px" } },
                h("strong", { style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis" } }, plugin.name),
                plugin.options
                    ? h(
                          "button",
                          {
                              type: "button",
                              "aria-label": `Configure ${plugin.name}`,
                              title: "Settings",
                              onClick: () => configure(plugin.name),
                              style: { background: "none", border: "none", color: "inherit", cursor: "pointer", fontSize: "18px", opacity: 0.75 },
                          },
                          h(
                              "svg",
                              { viewBox: "0 0 24 24", width: "1em", height: "1em", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true },
                              h("circle", { cx: 12, cy: 12, r: 3 }),
                              h("circle", { cx: 12, cy: 12, r: 7.5 }),
                              h("path", { d: "M12 1v3.5M12 19.5V23M1 12h3.5M19.5 12H23M4.2 4.2l2.5 2.5M17.3 17.3l2.5 2.5M4.2 19.8l2.5-2.5M17.3 6.7l2.5-2.5" }),
                          ),
                      )
                    : null,
                h(Switch, {
                    on,
                    label: plugin.name,
                    toggle: () => {
                        solder.setEnabled(plugin.name, !on);
                        redraw();
                    },
                }),
            ),
            h("span", { style: { fontSize: "13px", opacity: 0.75, lineHeight: 1.35 } }, plugin.description),
        );
    }

    function Field({ plugin, name, def, redraw }: { plugin: string; name: string; def: OptionDef; redraw(): void }) {
        const solder = getSolder();
        const value = solder.option(plugin, name);
        const save = (next: unknown) => {
            solder.setOption(plugin, name, next);
            redraw();
        };
        if (def.type === "boolean") {
            return h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "16px" } },
                h("span", null, def.label),
                h(Switch, { on: value, label: def.label, toggle: () => save(!value) }),
            );
        }
        const props = { "aria-label": def.label, style: FIELD };
        const input =
            def.type === "select"
                ? h(
                      "select",
                      { ...props, value, onChange: (e: any) => save(e.target.value) },
                      Object.entries(def.choices).map(([key, label]) => h("option", { key, value: key }, label)),
                  )
                : def.type === "number"
                  ? // Saved on leaving the field, so that half-typed numbers are not clamped.
                    h("input", { ...props, key: value, type: "number", min: def.min, max: def.max, defaultValue: value, onBlur: (e: any) => e.target.value !== "" && save(Number(e.target.value)) })
                  : h(def.multiline ? "textarea" : "input", {
                        ...props,
                        value,
                        rows: def.multiline ? 5 : undefined,
                        placeholder: def.placeholder,
                        onChange: (e: any) => save(e.target.value),
                    });
        return h("label", { style: { display: "flex", flexDirection: "column", gap: "6px" } }, h("span", null, def.label), input);
    }

    function Config({ plugin, redraw, close }: { plugin: Plugin; redraw(): void; close(): void }) {
        return h(
            "dialog",
            {
                id: "solder-config",
                // The top layer, so nothing in Fluxer's settings window can clip it.
                ref: (node: any) => node && !node.open && node.showModal?.(),
                onClose: close,
                // Keeps Escape and typing from reaching the window underneath.
                onKeyDown: (event: any) => event.stopPropagation(),
            },
            h("h2", { style: { margin: "0 0 4px" } }, plugin.name),
            h("p", { style: { margin: "0 0 16px", opacity: 0.75 } }, plugin.description),
            h(
                "div",
                { style: { display: "flex", flexDirection: "column", gap: "14px" } },
                Object.entries(plugin.options!).map(([name, def]) => h(Field, { key: name, plugin: plugin.name, name, def, redraw })),
            ),
            h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", marginTop: "20px" } },
                h(
                    "button",
                    {
                        type: "button",
                        style: BUTTON,
                        onClick: () => {
                            for (const [name, def] of Object.entries(plugin.options!)) getSolder().setOption(plugin.name, name, def.default);
                            close();
                        },
                    },
                    "Reset to defaults",
                ),
                h("button", { type: "button", style: BUTTON, onClick: close }, "Done"),
            ),
        );
    }

    function UpdateLine() {
        const React = react();
        const state = React.useSyncExternalStore(updates.watch, updates.current);
        const [phase, setPhase] = React.useState("idle");
        // Also with the Updater plugin off, which has nothing to show until then.
        React.useEffect(() => void updates.load(), []);
        const { text, button } = describeUpdate(state, phase);
        async function check() {
            setPhase("checking");
            await updates.check();
            setPhase("checked");
        }
        return h(
            "div",
            { style: { display: "flex", gap: "12px", alignItems: "center", minHeight: "36px" } },
            h("span", { role: "status", style: { flex: 1 } }, text),
            button ? h("button", { type: "button", style: BUTTON, onClick: button === "Check for Updates" ? check : updates.act }, button) : null,
        );
    }

    function Tab() {
        const React = react();
        const solder = getSolder();
        const [, setRevision] = React.useState(0);
        const [query, setQuery] = React.useState("");
        const [filter, setFilter] = React.useState("all");
        const [configuring, setConfiguring] = React.useState(null);
        const redraw = () => setRevision((revision: number) => revision + 1);

        const words = query.trim().toLowerCase();
        const shown = solder.plugins
            .filter(p => !p.required)
            .filter(p => filter === "all" || solder.isEnabled(p.name) === (filter === "enabled"))
            .filter(p => `${p.name} ${p.description}`.toLowerCase().includes(words))
            .sort((a, b) => a.name.localeCompare(b.name));
        const open = solder.plugins.find(p => p.name === configuring);
        const waiting = solder.reloadNeeded();
        const problems = [...solder.unmatched().map(name => `No match: ${name}`), ...solder.errors];

        const heading = [
            h("style", { key: "style" }, CSS),
            h("h2", { key: "title" }, "Solder"),
        ];
        const list = problems.length ? h("ul", null, ...problems.map((text, index) => h("li", { key: index }, text))) : null;

        return h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: "16px" } },
            heading,
            h(UpdateLine),
            waiting.length
                ? h(
                      "div",
                      { style: { ...FIELD, display: "flex", gap: "12px", alignItems: "center", borderColor: "var(--status-idle)" } },
                      h("span", { style: { flex: 1 } }, `Reload to apply: ${waiting.join(", ")}`),
                      h("button", { type: "button", style: BUTTON, onClick: reload }, "Reload Fluxer"),
                  )
                : null,
            h(
                "div",
                { style: { display: "flex", gap: "8px" } },
                h("input", {
                    type: "search",
                    "aria-label": "Search plugins",
                    placeholder: "Search plugins...",
                    value: query,
                    onChange: (e: any) => setQuery(e.target.value),
                    style: { ...FIELD, flex: 1, minWidth: 0 },
                }),
                h(
                    "select",
                    { "aria-label": "Filter", value: filter, onChange: (e: any) => setFilter(e.target.value), style: FIELD },
                    h("option", { value: "all" }, "All"),
                    h("option", { value: "enabled" }, "Enabled"),
                    h("option", { value: "disabled" }, "Disabled"),
                ),
            ),
            h(
                "div",
                { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "10px" } },
                shown.map(plugin => h(Card, { key: plugin.name, plugin, redraw, configure: setConfiguring })),
            ),
            shown.length ? null : h("p", null, "No plugins match."),
            open ? h(Config, { plugin: open, redraw, close: () => setConfiguring(null) }) : null,
            list,
        );
    }

    return {
        name: "Settings",
        description: "This page.",
        required: true,
        overrides: [
            {
                module: `${UTILS}/SettingsConstants.tsx`,
                exportName: "getSettingsTabs",
                wrap: original => (i18n: unknown) => [
                    ...original(i18n),
                    { type: TAB, category: "app_settings", label: "Solder", icon: Icon },
                ],
            },
            {
                module: `${UTILS}/DesktopSettingsTabs.ts`,
                exportName: "getSettingsTabComponent",
                wrap: original => (type: string) => (type === TAB ? Tab : original(type)),
            },
        ],
    };
}
