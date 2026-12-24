const DEMO_TOKEN = 'zw9FxdieGsJctFad';

const ORNAMENTS = new Map([
  [
    DEMO_TOKEN,
    {
      id: 'demo',
      title: 'Новогодний шарик',
      author: '',
      greeting: '',
      file: './assets/ornaments/demo.sog',
      bytes: 2983918,
      model: {
        radius: 1,
        center: [0, 0, 0],
        rotation: [0, 0, 0],
      },
    },
  ],
]);

export function resolveOrnament() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('k');

  if (!token) {
    if (import.meta.env.DEV) {
      return { ornament: ORNAMENTS.get(DEMO_TOKEN), demo: true };
    }
    return { ornament: null, demo: false, missingToken: true };
  }

  return { ornament: ORNAMENTS.get(token) ?? null, demo: false, missingToken: false };
}
