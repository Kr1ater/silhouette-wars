export const lessons = [
  {
    text: '1 / 3 · Проложите копьё от базы к короне по пяти меткам.',
    cells: [
      [-2, 4],
      [-1, 3],
      [0, 2],
      [0, 1],
      [0, 0],
    ],
  },
  {
    text: '2 / 3 · Укрепите корону щитом. Соберите плотную группу.',
    cells: [
      [0, 0],
      [-1, 0],
      [-1, 1],
      [0, 1],
      [1, 0],
    ],
  },
  {
    text: '3 / 3 · Соберите клещи вокруг короны. Третий класс даст +1 очка.',
    cells: [
      [-1, 0],
      [-1, 1],
      [0, 1],
      [1, 0],
      [1, -1],
    ],
  },
];
export const provinces = [
  { name: 'Рисовые поля', map: 'valley', level: 'easy', vpToWin: 8, turnTimerSec: 30, generalB: 'akira' },
  { name: 'Каменные врата', map: 'pass', level: 'easy', vpToWin: 10, turnTimerSec: 20, generalB: 'tomoe' },
  { name: 'Речной рубеж', map: 'river', level: 'tactical', vpToWin: 12, turnTimerSec: 18, generalB: 'ren' },
  {
    name: 'Облачный пик',
    map: 'pass',
    level: 'tactical',
    vpToWin: 14,
    turnTimerSec: 15,
    fog: true,
    generalB: 'akira',
  },
  {
    name: 'Осада столицы',
    map: 'river',
    level: 'predictor',
    vpToWin: 16,
    turnTimerSec: 12,
    fog: true,
    generalB: 'tomoe',
  },
];
