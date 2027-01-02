// Gurudevi decorators only record their values; ontology/api/emit.mjs reads them back.
const put = (ctx, name, target, value) =>
  ctx.program.stateMap(Symbol.for(`gurudevi.${name}`)).set(target, value);

export const $decorators = {
  Gurudevi: {
    query: (ctx, t) => put(ctx, 'kind', t, 'query'),
    command: (ctx, t) => put(ctx, 'kind', t, 'command'),
    capability: (ctx, t, id) => put(ctx, 'capability', t, id),
    step: (ctx, t, id) => put(ctx, 'step', t, id),
    edits: (ctx, t, cls) => put(ctx, 'edits', t, cls),
    outside: (ctx, t, why) => put(ctx, 'outside', t, why),
    requiresBond: (ctx, t, entity, capacities) =>
      put(ctx, 'requiresBond', t, { entity, capacities }),
    delegable: (ctx, t, mode) => put(ctx, 'delegable', t, mode),
    offline: (ctx, t) => put(ctx, 'offline', t, true),
    idempotent: (ctx, t) => put(ctx, 'idempotent', t, true),
    rate: (ctx, t, rateClass) => put(ctx, 'rate', t, rateClass),
  },
};
