const toggle = document.querySelector<HTMLButtonElement>('#mobile-toolbox-toggle')!;
const label = toggle.querySelector('span')!;

toggle.addEventListener('click', () => {
  const expanded = toggle.getAttribute('aria-expanded') === 'false';
  toggle.setAttribute('aria-expanded', String(expanded));
  label.textContent = expanded ? '收起预设和工具' : '展开预设和工具';
});
