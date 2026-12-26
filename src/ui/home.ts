import { TELESCOPE_PRESET_ID } from '../engine/presets.js';

export const LIFE_QUESTIONS = [
  {
    preset: 'half-lens',
    visual: 'camera',
    topic: '相机 · 成像',
    title: '遮住半片镜头，照片会少一半吗？',
    preview: '先猜一猜，再挡住半片镜头，看屏上的图案。',
    step: '在实验面板选一个猜想，或把画布上的黑色遮光板往下拖。看看屏上的 F 是否完整、有没有变暗。',
  },
  {
    preset: 'convex-mirror',
    visual: 'mirror',
    topic: '路口圆镜 · 反射',
    title: '路口圆镜里的车为什么显得更小？',
    preview: '把物体移近圆镜，比比实物和镜中像的大小。',
    step: '把画布上的 F 拖近凸面镜，看看镜后的虚线 F 是怎样变大的。再比较它和原来的 F 谁更大。',
  },
  {
    preset: 'water-index',
    visual: 'water',
    topic: '杯中的吸管 · 折射',
    title: '为什么吸管一进水就像折断了？',
    preview: '改变光射向水面的角度，看看光在哪里转弯。',
    step: '把光路倒过来看，眼睛沿空气中的光线往水里看。虚线指向较浅的视位置，所以鱼看起来比实际浅，筷子在水下的一段也像错开了。试着在实验面板调节「入射角」。',
  },
  {
    preset: 'lens',
    visual: 'camera',
    topic: '相机 · 对焦',
    title: '相机是怎么把照片拍清楚的？',
    preview: '移动接收图案的光屏，找出最清楚的位置。',
    step: '先在实验面板打开「成像」。把画布最右边的光屏向左拖一点，再慢慢拖回原位，观察屏上的 F 怎样从模糊变清楚。',
  },
  {
    preset: 'mirror',
    visual: 'vanity',
    topic: '穿衣镜 · 虚像',
    title: '往镜子走一步，镜中的你会走几步？',
    preview: '移动代表你的发光点，看看镜后的像往哪儿走。',
    step: '把左边的发光点水平拖向镜面，观察右边标有「虚像」的圆点。对照网格，比较两个点各自向镜面移动了几格。',
  },
  {
    preset: 'concave-mirror',
    visual: 'vanity',
    topic: '化妆镜 · 放大',
    title: '为什么有的化妆镜能把脸照大？',
    preview: '把画布上的 F 移近凹面镜，看看镜中像会怎样变。',
    step: '当脸在焦点和凹面镜之间时，反射光在镜前散开。顺着两条红色虚线往镜后看，它们的交点就是 F 顶端看起来所在的位置。比较镜后和镜前的 F，再试着把物体移到焦点外。',
  },
  {
    preset: 'prism',
    visual: 'spectrum',
    topic: '彩色光斑 · 色散',
    title: '一束白光怎么变成了彩色光？',
    preview: '让白光通过三棱镜，比较红光和紫光转过的角度。',
    step: '观察三棱镜右边展开的色带。点选左侧光源，在「参数」里把波长从白光改为一种颜色，看看色带会怎样变化。',
  },
  {
    preset: TELESCOPE_PRESET_ID,
    visual: 'binoculars',
    topic: '双筒望远镜 · 全反射',
    title: '望远镜里的棱镜怎么让光拐直角？',
    preview: '跟着 F 光源的光线，看看它怎样在上方光屏投出横着的 F。',
    step: '沿红色实线从左往右看，光线在棱镜斜面转了 90°，射向上方的光屏。在「成像」比较光屏上的横向 F 和左边直立的 F。',
  },
] as const;

export function renderHomeQuestions(list: HTMLElement): void {
  const questions = [...LIFE_QUESTIONS];
  const cards = document.createDocumentFragment();
  for (let i = 0; i < 3; i++) {
    const pick = i + Math.floor(Math.random() * (questions.length - i));
    [questions[i], questions[pick]] = [questions[pick], questions[i]];
    const question = questions[i];
    const link = document.createElement('a');
    link.className = 'question-card';
    link.href = `#experiment=${question.preset}`;
    link.innerHTML = `
      <div class="question-art question-art-${question.visual}" aria-hidden="true">
        <span></span><i></i><b></b>
      </div>
      <div class="question-copy">
        <p class="question-topic">${question.topic}</p>
        <h3>${question.title}</h3>
        <p class="question-preview">${question.preview}</p>
        <span class="question-action">开始实验 <span aria-hidden="true">→</span></span>
      </div>`;
    cards.append(link);
  }
  list.replaceChildren(cards);
}
