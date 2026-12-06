# Voice transcription eval, 2026-12-05

Audio: Windows SAPI text-to-speech (US English voice), WAV files of 9 to 10 s. **This is not real Ghanaian-accented speech.** It tests vocabulary biasing only. Accented speech is not verified.

Prompt: `TRANSCRIBE_PROMPT` in `seltra-web/backend/src/builder/transcribe.service.ts`.

| # | Spoken | Workers AI + prompt | Groq + prompt | Workers AI, no prompt | Groq, no prompt |
|---|---|---|---|---|---|
| 0 | Add a mobile money checkout to my kente store in Accra, and make the hero section green. | exact (4.3 to 5.5 s) | "Acra" (0.8 to 1.2 s) | n/a | n/a |
| 1 | Kwame Mensah sells waakye and kelewele in Kumasi for fifteen cedis. | exact apart from case (2.4 s) | "Waku", "Keliwele" (1.3 s) | "Wakui", "Keliwal", "sadis" | "Wakuy", "Keliwal", "sadis" |
| 2 | Add Telecel Cash and AirtelTigo Money next to MTN MoMo at checkout. | exact apart from case (2.2 s) | exact apart from case (1.2 s) | "AirTeltego" | "TELUSL", "AirTeltego" |
| 3 | Ama Serwaa wants a shea butter store with a Twi greeting that says akwaaba and medaase. | "Amasawa", "chee", "me das" (1.7 s) | "Amasawa", "chea", "me das" (0.6 s) | same errors, "Akwaba" | same errors, "Akwaba" |
| 4 | Make the hero section green, add a Paystack button, and show prices in GHS. | exact (4.6 s) | exact (0.7 s) | exact | exact |

Findings:
- The vocabulary prompt fixes most commerce terms ("cedis", "Telecel", "AirtelTigo", "waakye"). Keep it.
- Workers AI with the prompt was the most accurate. Groq was 2 to 6 times faster.
- Personal names and Twi words ("Serwaa", "medaase") still fail. Merchants should edit the transcript before sending; the composer already allows this.
- Cost: Workers AI $0.0005 per audio minute, Groq $0.04 per audio hour with a 10 s minimum. Both are negligible at 1,000 users.
