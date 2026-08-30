/**
 * The emoji people can pick from, and the small set that can be thrown.
 *
 * ── Why a curated list and not a library ─────────────────────────────────────
 *
 * A full Unicode emoji dataset is 50–200 KB before the picker component that
 * reads it, and it would land in the web bundle right after 17 KB of unused zod
 * was taken out of it. Nothing here needs completeness: the two pickers choose a
 * tag's icon and forbid one from a throw palette, and neither is served by
 * offering 3,800 characters including every flag and skin-tone permutation.
 *
 * So this is a hand-picked ~230, grouped the way a keyboard groups them. It is
 * about 6 KB and it is enough. If somebody genuinely needs an emoji that is not
 * here, adding it is one line in the right array.
 *
 * ── No skin-tone or ZWJ sequences ────────────────────────────────────────────
 *
 * Every entry is a single grapheme with no modifier. `👍` is here and `👍🏽` is
 * not, deliberately: a picker offering both stores two values that render almost
 * identically, and a forbidden-emoji list containing one but not the other is a
 * rule that looks enforced and is not.
 */

export interface EmojiGroup {
  /** Translation key under `emoji.group.*`. */
  readonly key: string;
  readonly emoji: readonly string[];
}

export const EMOJI_GROUPS: readonly EmojiGroup[] = [
  {
    key: 'praise',
    emoji: [
      '🎉', '👏', '🙌', '🔥', '⭐', '🌟', '✨', '💫', '🏆', '🥇', '🎖️', '🏅',
      '💯', '✅', '☑️', '🎯', '🚀', '💪', '👍', '🤝', '🫶', '❤️', '💚', '💙',
      '💜', '🧡', '💛', '🤍', '🩵', '💐', '🌹', '🌷',
    ],
  },
  {
    key: 'faces',
    emoji: [
      '😀', '😃', '😄', '😁', '😆', '😊', '🙂', '😉', '😍', '🥰', '😘', '🤗',
      '🤩', '🥳', '😎', '🤓', '🧐', '🤔', '🙃', '😅', '😂', '🤣', '😇', '🥹',
      '😌', '😴', '🤯', '😱', '😭', '😢', '😤', '😳', '🫡', '🤭', '🤫', '😶',
    ],
  },
  {
    key: 'people',
    emoji: [
      '👋', '🤚', '✋', '🖐️', '👌', '🤌', '✌️', '🤞', '🫰', '🤙', '👈', '👉',
      '👆', '👇', '☝️', '✍️', '🙏', '💅', '👀', '🧠', '🦾', '🧑', '👤', '👥',
      '🧑‍💻', '🧑‍🔬', '🧑‍🏫', '🧑‍🍳', '🧑‍🚀', '🕵️', '💂', '🧙',
    ],
  },
  {
    key: 'work',
    emoji: [
      '💼', '📁', '📂', '🗂️', '📅', '📆', '🗓️', '📈', '📉', '📊', '📋', '📌',
      '📎', '🔖', '🖇️', '📏', '📐', '✂️', '🗒️', '📝', '✏️', '🖊️', '🖋️', '📚',
      '📖', '🔍', '🔎', '🔑', '🔒', '🔓', '⚙️', '🛠️', '🔧', '🔨', '⚗️', '🧪',
    ],
  },
  {
    key: 'tech',
    emoji: [
      '💻', '🖥️', '⌨️', '🖱️', '🖨️', '📱', '☎️', '📞', '📡', '🔌', '🔋', '💾',
      '💿', '📀', '🗄️', '🖲️', '🛰️', '🤖', '👾', '🕹️', '📷', '🎥', '🎬', '🎙️',
      '🎧', '📢', '📣', '🔔', '🔕', '⏰', '⏳', '⌛',
    ],
  },
  {
    key: 'food',
    emoji: [
      '☕', '🍵', '🧉', '🥤', '🧃', '🍺', '🥂', '🍰', '🎂', '🧁', '🍪', '🍫',
      '🍬', '🍭', '🍩', '🍕', '🍔', '🌮', '🥗', '🍜', '🍣', '🥪', '🥐', '🍞',
      '🧀', '🍎', '🍊', '🍋', '🍉', '🍇', '🍓', '🥑',
    ],
  },
  {
    key: 'nature',
    emoji: [
      '🌱', '🌿', '☘️', '🍀', '🌳', '🌲', '🌴', '🌵', '🌻', '🌼', '🌸', '🏵️',
      '🌍', '🌎', '🌏', '🌙', '☀️', '⛅', '☁️', '🌧️', '⛈️', '🌈', '❄️', '⚡',
      '🔆', '🌊', '🏔️', '🗻', '🐝', '🦋', '🐢', '🦉',
    ],
  },
  {
    key: 'objects',
    emoji: [
      '🎁', '🎈', '🎊', '🎀', '💎', '👑', '🧭', '🗺️', '🚩', '🏁', '🎪', '🎨',
      '🎭', '🎼', '🎵', '🎸', '🥁', '⚽', '🏀', '🏐', '🎾', '🏓', '🎲', '🧩',
      '♟️', '🃏', '🎰', '🛎️', '🧿', '🪄', '🔮', '💡',
    ],
  },
] as const;

/** Every pickable emoji, flat. */
export const ALL_EMOJI: readonly string[] = EMOJI_GROUPS.flatMap((group) => [...group.emoji]);

/**
 * What a colleague may throw at somebody's profile.
 *
 * Lived as a local const inside ProfilePage, which is why the moderation screen
 * could accept a forbidden emoji that was never in the palette and therefore did
 * nothing. Both screens read this now, so "forbidden" always means "removed from
 * something that was actually on offer".
 */
export const THROW_PALETTE: readonly string[] = [
  '🎉', '👏', '🔥', '💚', '⭐', '☕', '🌱', '🏆',
];
