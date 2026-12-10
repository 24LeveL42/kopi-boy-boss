/**
 * The neutral starting texts for a merchant announcement (Boss pre-fills
 * them in New merchant announcement; HQ writes the real message over the
 * [ ] lines before publishing).
 *
 * House rules for merchant messages (checked in merchant-announcements.ts):
 * - signed "Kumar", never "Kopi Boy Management";
 * - the WhatsApp contact is 8951 2323 (as plain digits, not a link);
 * - never the 15% commission figure (the database refuses it too).
 * Offer wording is NOT built in here: HQ types it into an announcement by
 * hand when it is needed.
 *
 * Pure module so `node --test` can load it.
 */
import { LINK_PLACEHOLDER } from "./rider-announcement-texts.ts";

export const MERCHANT_SIGNATURE = "Kumar";
export const MERCHANT_CONTACT = "8951 2323";
/** The line HQ replaces with the real announcement (Boss warns while it is still there). */
export const WRITE_HERE_LINE = "[Write your announcement here.]";

/** The button merchants press in the Partner app (shown in Boss's preview). */
export const DISMISS_BUTTON_LABEL = "Dismiss";

export const MERCHANT_TEMPLATE_WHATSAPP = [
  "**📢 KOPI BOY – MERCHANT ANNOUNCEMENT**",
  "",
  "Dear Merchant,",
  "",
  "You have a new announcement from Kopi Boy in your Partner app.",
  "",
  "Please tap the link below to read it:",
  "",
  `🔗 ${LINK_PLACEHOLDER}`,
  "",
  `If you have any questions, WhatsApp me at ${MERCHANT_CONTACT}.`,
  "",
  "Thank you,",
  `**${MERCHANT_SIGNATURE}**`,
  "Kopi Boy",
].join("\n");

export const MERCHANT_TEMPLATE_BODY = [
  "# 📢 Kopi Boy – Merchant Announcement",
  "",
  "Dear Merchant,",
  "",
  WRITE_HERE_LINE,
  "",
  `If you have any questions, WhatsApp me at **${MERCHANT_CONTACT}**.`,
  "",
  "Thank you,",
  "",
  `**${MERCHANT_SIGNATURE}**`,
  "Kopi Boy",
].join("\n");

export const MERCHANT_TEMPLATE = {
  title: "Merchant announcement",
  body: MERCHANT_TEMPLATE_BODY,
  whatsapp_message: MERCHANT_TEMPLATE_WHATSAPP,
  audience: "all" as const,
  send_on: null as string | null,
};
