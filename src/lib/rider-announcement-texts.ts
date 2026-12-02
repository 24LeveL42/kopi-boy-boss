/**
 * The APPROVED texts for the first rider announcement (system testing before
 * the 22 December 2026 launch). Do not reword them here: tests check them
 * character for character. HQ may edit a copy in Boss before publishing.
 *
 * The WhatsApp message is the approved one with its placeholder line
 * "[Open Partner App – View Announcement]" replaced by {LINK}; Boss puts the
 * real link (https://partners.kopi-boy.com/announcements/<id>) there when HQ
 * sends it, so the message carries exactly one web address.
 *
 * Pure module so `node --test` can load it.
 */

export const LINK_PLACEHOLDER = "{LINK}";

/** The placeholder in the approved message that {LINK} replaces. */
export const APPROVED_LINK_LINE = "[Open Partner App – View Announcement]";

export const FIRST_ANNOUNCEMENT_WHATSAPP = [
  "**📢 KOPI BOY – IMPORTANT RIDER ANNOUNCEMENT**",
  "",
  "Dear Rider,",
  "",
  "You have received an important announcement from the Kopi Boy Team regarding our upcoming system testing before our official launch on **22 December 2026**.",
  "",
  "We sincerely request your support and cooperation as we prepare for this exciting milestone.",
  "",
  "Please click the link below to open your Kopi Boy Partner Application, read the full announcement, and acknowledge that you have received it.",
  "",
  `🔗 ${LINK_PLACEHOLDER}`,
  "",
  "Your participation and support are extremely valuable to us. Together, we can make Kopi Boy's launch a success!",
  "",
  "Thank you for being part of our journey.",
  "",
  "**Kopi Boy Team 🛵❤️**",
].join("\n");

/** What the Partner app's announcement page shows (Markdown). */
export const FIRST_ANNOUNCEMENT_BODY = [
  "# 📢 KOPI BOY – IMPORTANT RIDER ANNOUNCEMENT",
  "",
  "**System Testing: 5 & 6 December 2026**",
  "",
  "**Location: East Area, Singapore**",
  "",
  "Dear Riders,",
  "",
  "As we prepare for the official launch of Kopi Boy on **22 December 2026**, we will be conducting live system testing this Saturday and Sunday, 5 and 6 December.",
  "",
  "We sincerely request your support and cooperation during this important testing period.",
  "",
  "### How Will the Testing Work?",
  "",
  "Selected customers will place actual food delivery orders through the Kopi Boy platform.",
  "",
  "Available riders will receive delivery notifications through the Partner Application.",
  "",
  "Riders may voluntarily accept these orders, collect food from the merchants, and deliver it to customers as usual.",
  "",
  "**These are real, paid deliveries!**",
  "",
  "Merchants will pay riders their normal delivery fees, just like regular deliveries.",
  "",
  "### We Need Your Support! ❤️",
  "",
  "We kindly encourage riders in the **East Area** to switch on their Partner Applications and remain available whenever possible during the testing period.",
  "",
  "Your participation will help us identify technical issues, improve our delivery system, and prepare for a successful launch.",
  "",
  "Every delivery you complete will make a meaningful difference.",
  "",
  "**Together, we can make Kopi Boy a success!**",
  "",
  "### Upcoming Testing Sessions",
  "",
  "Before our official launch on 22 December 2026, we will also conduct testing sessions in other parts of Singapore, including the North, South, East and West regions.",
  "",
  "We aim to notify you **2–3 days in advance** through WhatsApp whenever testing is scheduled.",
  "",
  "When you receive a notification for your area, please switch on your Partner Application and participate whenever your schedule permits.",
  "",
  "Participation is entirely voluntary. There are no compulsory shifts or penalties for declining orders.",
  "",
  "Thank you for your valuable support and cooperation.",
  "",
  "**Kopi Boy Team 🛵❤️**",
].join("\n");

/** The acknowledgement button in the Partner app (shown in Boss's preview). */
export const ACKNOWLEDGE_BUTTON_LABEL = "I HAVE READ & ACKNOWLEDGED";

/**
 * The first announcement as Boss pre-fills it. Audience "all": the text is
 * addressed to East riders but also tells every rider about the sessions in
 * other regions. HQ can switch to East only before publishing.
 */
export const FIRST_ANNOUNCEMENT = {
  title: "System Testing: 5 & 6 December 2026 (East)",
  body: FIRST_ANNOUNCEMENT_BODY,
  whatsapp_message: FIRST_ANNOUNCEMENT_WHATSAPP,
  audience: "all" as const,
  regions: [] as string[],
  test_area: "East Area, Singapore",
  test_start: "2026-12-05",
  test_end: "2026-12-06",
  send_on: "2026-12-03",
};
