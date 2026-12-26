import { t, ru } from './sound.js';
import { GENERALS } from './engine.js';
import { CLASS_META } from './classifier.js';
export const names = { akira: t('Akira', 'Акира'), tomoe: t('Tomoe', 'Томоэ'), ren: t('Ren', 'Рэн') };
export const skills = { akira: t('Assault', 'Штурм'), tomoe: t('Rampart', 'Оплот'), ren: t('Tribute', 'Дань') };
export const detail = (g) =>
  ru
    ? GENERALS[g].detail
    : {
        akira: 'Ignore armor and bastions this turn. Clashes still apply.',
        tomoe: 'Fortify the shape you hold and restore your keep’s defenses.',
        ren: 'Collect an extra point for each objective you control this turn.',
      }[g];
export const maps = { valley: t('Valley', 'Долина'), pass: t('Pass', 'Перевал'), river: t('River', 'Река') };
export const levels = {
  easy: t('Novice', 'Новичок'),
  tactical: t('Tactician', 'Тактик'),
  predictor: t('Strategist', 'Стратег'),
};
export const titles = t(
  ['Rice Fields', 'Stone Gate', 'River Watch', 'Cloud Peak', 'The Capital'],
  ['Рисовые поля', 'Каменные врата', 'Речной рубеж', 'Облачный пик', 'Осада столицы'],
);
export const shape = (c) =>
  !c ? '—' : ru ? CLASS_META[c].ru : { SPEAR: 'Spear', SHIELD: 'Shield', PINCER: 'Pincer' }[c];
export const legend = {
  SPEAR: t('Dragon', 'Дракон'),
  SHIELD: t('Turtle', 'Черепаха'),
  PINCER: t('Scorpion', 'Скорпион'),
};
export const stages = {
  plan: t('Draw', 'Рисуйте'),
  shift: t('Shift', 'Сдвиг'),
  reveal: t('Clash', 'Схватка'),
  end: t('Final', 'Итог'),
  replay: t('Replay', 'Повтор'),
};
export const events = {
  quake: t('Landslide', 'Обвал'),
  ebb: t('Low tide', 'Отлив'),
  flood: t('Flood', 'Паводок'),
  eclipse: t('Eclipse', 'Затмение'),
  fall: t('Rim collapse', 'Обрушение края'),
};
export const bonus = {
  gold: t('Kintsugi', 'Кинцуги'),
  living: t('Living shape', 'Живой строй'),
  pattern: t('Pattern', 'Узор'),
  raid: t('Raid', 'Налёт'),
  clash: t('Clash', 'Схватка'),
  combo: t('Combo +1', 'Серия +1'),
  encircle: t('Envelop', 'Охват'),
  mirror: t('Symmetry', 'Симметрия'),
  ma: t('Void +1', 'Пустота +1'),
  lane: t('Corridor', 'Коридор'),
  triangle: t('Triangle', 'Треугольник'),
  lantern: t('Lantern', 'Фонарь'),
};
export const guide = t(
  [
    'Draw five connected hexes touching your land. Tap to erase. Both armies plan in secret for 12 seconds. When the ink appears, lift one hex and set it elsewhere within 4 seconds, or keep your shape. Timeouts finish your plan or keep the original.',
    'Take two enemy keeps linked back to your own, or reach the score goal. A crown pays 2 per turn, each beacon 1. Hold all three for another point. After turn 10, score wins, then land, then sudden death.',
    'Shape decides contested hexes. A spear pierces, a shield armors, and a pincer surrounds. Equal classes compare support. A deadlock can leave a crater.',
    '◆ Bastions absorb a hit. Two supplied neighbors break a bastion. ◇ Armor stops one non-spear attack. Isolated land fades after two turns. In fog, scout within two steps.',
    'Keep four hexes and change class next turn to armor your living shape. Hold at least four cells twice in a class to unlock its sixth hex once. The first five set the class. Three different classes in a row earn 1 point.',
    'Earn up to three seals for holding the pattern (any rotation or reflection), changing a living shape, winning a clash, hitting three enemies, symmetry across the board, repairing gold, enveloping a point or completing a combo. Spend all three on one command per battle.',
    'Surround empty space. One cell scores 1, a line joins your army, a triangle armors its rim, a larger pocket lights a beacon for two turns. Craters cool to gold. Repair with a shield for armor, pincers for a neighbor or a spear to extend and potentially bridge terrain.',
    'Watch the ! marks. A landslide or low tide comes on turn 4, a flood on 7, fog on 9. On turn 10 the unprotected outer rim disappears. Keeps and objectives survive.',
  ],
  [
    'Соедини пять клеток, касаясь своей земли. Повторный клик стирает клетку. На тайный план есть 12 секунд. После раскрытия убери одну клетку и поставь в другом месте за 4 секунды или оставь строй. По таймеру план достроится, а сдвиг отменится.',
    'Захвати два вражеских дома со снабжением от своей базы или набери нужные очки. Корона даёт 2 за ход, маяк 1, все три точки дают ещё 1. После десятого хода сравниваются очки, затем земли. При равенстве будет дополнительный ход.',
    'Спорные клетки получает сильнейшая фигура. Копьё пробивает, щит укрепляет, клещи окружают. При одинаковых классах важна поддержка соседей. Ничья может оставить кратер.',
    '◆ Бастион выдерживает удар. Два соседа со снабжением ломают его. ◇ Броня защищает от удара любым классом, кроме копья. Отрезанная земля теряется через два хода. В тумане видно на две клетки.',
    'Сохрани четыре клетки и смени класс на следующем ходу, чтобы укрепить живой строй. Дважды удержи хотя бы четыре клетки одним классом, и сможешь один раз добавить шестую. Класс определяют первые пять. Три разных класса подряд дают 1 очко.',
    'Печати дают за удержанный узор с любым поворотом или отражением, живой строй, победу в схватке, три попадания, симметрию по оси поля, золото, охват точки или серию. Три печати активируют один приказ полководца за бой.',
    'Окружай пустоту. Одна клетка даёт 1 очко, линия переходит к тебе, треугольник укрепляет контур, а большая полость зажигает маяк на два хода. Кратеры остывают и становятся золотыми. Щит чинит их с бронёй, клещи захватывают соседа, копьё продвигается и может навести мост.',
    'Следи за метками ! На 4-м ходу обвал или отлив, на 7-м паводок, на 9-м туман. На 10-м ходу край поля обрушится. Дома и точки уцелеют.',
  ],
);
export const instructions = t(
  [
    'Follow the dots from your blue keep to the crown.',
    'Cover the crown with a compact shield.',
    'Draw the same shield. You will change it after the reveal.',
  ],
  [
    'Пройди по меткам от синего дома к короне.',
    'Накрой корону плотным щитом.',
    'Повтори щит. После раскрытия изменим его.',
  ],
);
export const asText = (h) =>
  shape(h.classA) + ' +' + h.vpGained.A + '   /   ' + shape(h.classB) + ' +' + h.vpGained.B;
