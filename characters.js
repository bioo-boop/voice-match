// 자체 캐릭터와 도전 과제. 원본 소리는 모두 이 값으로 만드는 합성음이다.
// v: 음절별 모음, n: 음절별 높이(Hz), dur: 길이(초)
window.CHARACTERS = [
  { id: 'jjirit', name: '찌릿', voice: { formant: 1.15, breath: 0.02 }, lines: [
    { name: '번쩍 외침', script: '삐리 삐리 짜아아!', v: 'iiiiaaa', n: [520, 620, 520, 620, 820, 780, 640], dur: 3.2 },
    { name: '구름 굴리기', script: '우루루루 빠지이익!', v: 'uuuuaiii', n: [400, 430, 460, 500, 700, 760, 800, 720], dur: 3.6 },
    { name: '비 부르기', script: '이리 와라 이리 오오!', v: 'iiaaiioo', n: [560, 500, 640, 560, 600, 540, 760, 600], dur: 3.8 } ] },
  { id: 'popo', name: '포포', voice: { formant: 1.05, breath: 0.03 }, lines: [
    { name: '물 끓는 소리', script: '뽀고 뽀고 삐이이~', v: 'ooooiii', n: [280, 330, 280, 330, 480, 540, 580], dur: 3.2 },
    { name: '뚜껑 수다', script: '무리 무리 다 데우자!', v: 'uiuiaeua', n: [300, 360, 300, 360, 420, 380, 330, 290], dur: 3.4 },
    { name: '차 대접', script: '포포가 차 타 주께에', v: 'ooaaauee', n: [320, 320, 380, 420, 360, 300, 380, 440], dur: 3.8 } ] },
  { id: 'bami', name: '바미', voice: { formant: 1.1, breath: 0.12, tremble: 0.03 }, lines: [
    { name: '추운 날', script: '바미 바미 추우우…', v: 'aiaiuuu', n: [380, 420, 370, 410, 360, 340, 310], dur: 3.6 },
    { name: '붙잡기', script: '가지 마아 가지 마아…', v: 'aiaaaiaa', n: [400, 430, 460, 400, 390, 420, 440, 350], dur: 4.2 },
    { name: '부탁하기', script: '도토리 하나 주세요', v: 'ooiaaueo', n: [360, 380, 420, 390, 370, 400, 430, 470], dur: 4 } ] },
];
