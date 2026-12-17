// Mirrors the shape of Fluxer's rspack runtime: factory table on require.m,
// a { exports: {} } module cache, and require.d(exports, getters, values).
export function createRuntime(initial: Record<string, Function> = {}) {
    const cache: Record<string, { exports: any }> = {};
    const modules = { ...initial } as Record<string, Function>;
    function require(id: string): any {
        const cached = cache[id];
        if (cached !== void 0) return cached.exports;
        const module = (cache[id] = { exports: {} });
        modules[id].call(module.exports, module, module.exports, require);
        return module.exports;
    }
    const r = require as any;
    r.o = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
    r.d = (exports: object, getters: any, values: any) => {
        const define = (source: any, kind: string) => {
            for (const key in source) {
                if (r.o(source, key) && !r.o(exports, key)) {
                    Object.defineProperty(exports, key, { enumerable: true, [kind]: source[key] });
                }
            }
        };
        define(getters, "get");
        define(values, "value");
    };
    return {
        require: r,
        modules,
        /** What the real runtime does: publish the table on require.m. */
        boot() {
            r.m = modules;
        },
    };
}
