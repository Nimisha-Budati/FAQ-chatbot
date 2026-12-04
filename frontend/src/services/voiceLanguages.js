export const VOICE_LANGUAGES = [
  { label: 'English (India)', tag: 'en-IN' },
  { label: 'English (United States)', tag: 'en-US' },
  { label: 'Telugu', tag: 'te-IN' },
  { label: 'Hindi', tag: 'hi-IN' },
  { label: 'Tamil', tag: 'ta-IN' },
  { label: 'Kannada', tag: 'kn-IN' },
  { label: 'Malayalam', tag: 'ml-IN' }
];

export const DEFAULT_VOICE_LANGUAGE = 'en-IN';
export const VOICE_LANGUAGE_STORAGE_KEY = 'ai_faq_voice_language';

export function isSupportedVoiceLanguage(value) {
  return VOICE_LANGUAGES.some(language => language.tag === value);
}
