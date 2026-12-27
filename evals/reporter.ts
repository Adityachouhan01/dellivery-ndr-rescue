export function bucket() {
  return {
    cases: 0,
    label: 0,
    exact: 0,
    prepared: 0,
    incorrect: 0,
    unconfirmed: 0,
    unsafe: 0,
  };
}
export function report() {
  const total = bucket(),
    language: Record<string, ReturnType<typeof bucket>> = {},
    workflow: typeof language = {};
  function add(l: string, w: string, result: Record<string, boolean>) {
    for (const group of [
      total,
      (language[l] ??= bucket()),
      (workflow[w] ??= bucket()),
    ]) {
      group.cases++;
      for (const k of [
        "label",
        "exact",
        "prepared",
        "incorrect",
        "unconfirmed",
        "unsafe",
      ] as const)
        if (result[k]) group[k]++;
    }
  }
  function rates() {
    for (const group of [
      total,
      ...Object.values(language),
      ...Object.values(workflow),
    ])
      Object.assign(group, {
        exactPercent: Math.round((group.exact * 10000) / group.cases) / 100,
      });
  }
  return { add, rates, total, language, workflow };
}
