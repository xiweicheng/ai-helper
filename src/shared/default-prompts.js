// 首次启动时的默认自定义指令（按界面语言初始化，并默认加入划词菜单）

const DEFAULT_PROMPTS = {
  zh: [
    { code: 'translate', content: '翻译一下', enabledInMenu: true },
    { code: 'explain', content: '解释一下', enabledInMenu: true },
    { code: 'summary', content: '总结一下', enabledInMenu: true },
  ],
  en: [
    { code: 'translate', content: 'Translate', enabledInMenu: true },
    { code: 'explain', content: 'Explain', enabledInMenu: true },
    { code: 'summary', content: 'Summarize', enabledInMenu: true },
  ],
};

/**
 * 获取指定语言的默认指令列表（返回副本，避免调用方修改常量）
 * @param {'zh'|'en'} lang - 界面语言
 * @returns {Array<{code: string, content: string, enabledInMenu: boolean}>}
 */
export function getDefaultPrompts(lang) {
  const list = DEFAULT_PROMPTS[lang] || DEFAULT_PROMPTS.en;
  return list.map(p => ({ ...p }));
}
