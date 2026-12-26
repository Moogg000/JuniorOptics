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
] as const;

export function renderHomeQuestions(list: HTMLElement): void {
  for (const question of LIFE_QUESTIONS) {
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
    list.append(link);
  }
}
