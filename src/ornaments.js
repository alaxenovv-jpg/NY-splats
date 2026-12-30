const DEMO_TOKEN = 'zw9FxdieGsJctFad';

const ORNAMENTS = [
  {
    id: 'orn-01',
    token: DEMO_TOKEN,
    title: 'Новогодний шарик',
    placeholder: 'Желаю провести этот год так эмоционально, чтобы он точно запомнился! По возможности хорошими эмоциями хахаха',
    message: 'Спасибо за проведённое с тобой время, кроха. Я надеюсь, что в следующем году мы сможем узнать друг друга получше!',
    file: './assets/ornaments/demo.sog',
    bytes: 2970899,
    model: {
      radius: 1,
      center: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  },
  {
    id: 'orn-02',
    token: '1joqZmOq_fOQCdJ0',
    title: 'Новогодний шарик',
    placeholder: 'Кажется, слово года — нишевый. Не уверен, насколько оно описывает мой год, но желаю прожить следующий именно так!',
    message: 'Я тебя обожаю. Спасибо за вечера в дискорде, забавные картинки и много рилсов, они мне безумно нравятся.',
    file: './assets/ornaments/f6e21709.sog',
    bytes: 2951257,
    model: {
      radius: 1,
      center: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  },
  {
    id: 'orn-03',
    token: 'ynk6KaUwvqXCjz5D',
    title: 'Новогодний шарик',
    placeholder: 'Мне кажется, что в новом году может быть сложно. Но я знаю, что ты обязательно справишься! Мы справимся…',
    message: 'Это был необычный и интересный год. Не знаю, был ли он лучше предыдущего, но он мне понравился!',
    file: './assets/ornaments/9b62ccc3.sog',
    bytes: 2936073,
    model: {
      radius: 1,
      center: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  },
  {
    id: 'orn-04',
    token: 'iZ24p8hVjCvcAj1b',
    title: 'Новогодний шарик',
    placeholder: 'Будь моя воля, я бы хотел, чтобы все на свете только и смеялись по любому поводу, давай в следующем году постараемся?',
    message: 'Ты классный, знал? Спасибо за то что терпишь мои тупые шутки и сам их шутишь хахах. Очень дорожу тобой, сырник',
    file: './assets/ornaments/9293d02c.sog',
    bytes: 3049550,
    model: {
      radius: 1,
      center: [0, 0, 0],
      rotation: [0, 0, 0],
    },
  },
];

const DEFAULT_TOKEN = 'ynk6KaUwvqXCjz5D';

export function resolveGallery() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('k');

  if (!token) {
    const defaultIndex = ORNAMENTS.findIndex((item) => item.token === DEFAULT_TOKEN);
    return { ornaments: ORNAMENTS, ownerIndex: defaultIndex, demo: true, missingToken: false };
  }

  const ownerIndex = ORNAMENTS.findIndex((item) => item.token === token);
  if (ownerIndex < 0) {
    return { ornaments: ORNAMENTS, ownerIndex: -1, demo: false, missingToken: false };
  }
  return { ornaments: ORNAMENTS, ownerIndex, demo: false, missingToken: false };
}

export function captionFor(ornaments, ownerIndex, index) {
  const item = ornaments[index];
  if (!item) return '';
  if (index === ownerIndex && item.message) return item.message;
  return item.placeholder;
}
