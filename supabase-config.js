/* Supabase project: partner applications and speech recognition (see supabase/README.md).
   The anon key is public by design: access is limited by the database rules (RLS) in supabase/schema.sql.
   NEVER put the service_role key or the ElevenLabs key here: the ElevenLabs key is a Supabase secret. */
window.IND_SUPABASE = {
  url: "https://rmnhdtsjjvooijhmyfaw.supabase.co",
  anonKey: "sb_publishable_6ZdXz5TOscO66tuk_Qy5aA_jEYN7J3t",  // publishable key: Settings → API Keys (safe to publish)
  // Speech recognition through ElevenLabs Scribe (function supabase/functions/transcribe):
  //   "always" — every phrase goes to the server: Kazakh and Russian, any phone (default)
  //   "kazakh" — the server only for ҚАЗ and iPhone; Russian stays free in the browser (Chrome, Android)
  //   "off"    — the browser recognizer only
  stt: "always"
};
