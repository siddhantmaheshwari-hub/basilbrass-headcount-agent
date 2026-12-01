import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export type DietaryItem = { category: string; count: number; raw?: string };

export const uploads = pgTable("uploads", {
  id: serial("id").primaryKey(),
  filename: text("filename").notNull(),
  status: text("status").notNull(), // accepted | rejected
  eventCode: text("event_code"),
  hostEmail: text("host_email"),
  errors: jsonb("errors").$type<ValidationIssueJson[]>().notNull().default([]),
  warnings: jsonb("warnings").$type<ValidationIssueJson[]>().notNull().default([]),
  guestCount: integer("guest_count").notNull().default(0),
  eventId: integer("event_id"),
  hostNotified: boolean("host_notified").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ValidationIssueJson = {
  sheet: string;
  row?: number;
  column?: string;
  message: string;
};

export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    eventCode: text("event_code").notNull(),
    name: text("name").notNull(),
    venueCapacity: integer("venue_capacity").notNull(),
    hostEmail: text("host_email").notNull(),
    reminderGapMinutes: integer("reminder_gap_minutes").notNull(),
    rsvpWindowMinutes: integer("rsvp_window_minutes").notNull(),
    // validated -> sending_invites -> collecting -> closing -> closed
    status: text("status").notNull().default("validated"),
    uploadId: integer("upload_id"),
    warnings: jsonb("warnings").$type<ValidationIssueJson[]>().notNull().default([]),
    invitesStartedAt: timestamp("invites_started_at", { withTimezone: true }),
    windowClosesAt: timestamp("window_closes_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    finalReport: text("final_report"),
    finalTotal: integer("final_total"),
    aiCallCount: integer("ai_call_count").notNull().default(0),
    aiPaused: boolean("ai_paused").notNull().default(false),
    actualTurnout: integer("actual_turnout"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_status_idx").on(t.status)],
);

export const guests = pgTable(
  "guests",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id").notNull(),
    guestCode: text("guest_code").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    vip: boolean("vip").notNull().default(false),
    // pending_invite | invited | reminded_1 | reminded_2 | clarification_sent | attending | declined | unclear_final | opted_out
    status: text("status").notNull().default("pending_invite"),
    plusOnes: integer("plus_ones").notNull().default(0),
    dietary: jsonb("dietary").$type<DietaryItem[]>().notNull().default([]),
    repliedAt: timestamp("replied_at", { withTimezone: true }), // time of reply that made them attending (seat order)
    firstReplyAt: timestamp("first_reply_at", { withTimezone: true }),
    remindersSent: integer("reminders_sent").notNull().default(0),
    clarificationsSent: integer("clarifications_sent").notNull().default(0),
    emailsSent: integer("emails_sent").notNull().default(0),
    lastEmailedAt: timestamp("last_emailed_at", { withTimezone: true }),
    doNotContact: boolean("do_not_contact").notNull().default(false),
    undeliverable: boolean("undeliverable").notNull().default(false),
    finalStatus: text("final_status"), // ATTENDING | DECLINED | WAITLISTED | NO_REPLY
    seats: integer("seats").notNull().default(0),
    aiConfidence: real("ai_confidence"),
    aiEvidence: text("ai_evidence"),
    lastReplyExcerpt: text("last_reply_excerpt"),
    lastReplyAt: timestamp("last_reply_at", { withTimezone: true }),
    needsReview: boolean("needs_review").notNull().default(false),
  },
  (t) => [
    uniqueIndex("guests_event_code_uq").on(t.eventId, t.guestCode),
    index("guests_email_idx").on(t.email),
  ],
);

export const emailLog = pgTable(
  "email_log",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id"),
    guestId: integer("guest_id"),
    uploadId: integer("upload_id"),
    dedupeKey: text("dedupe_key").notNull(),
    type: text("type").notNull(), // invite | reminder | clarification | waitlist | escalation | final | rejected
    toAddr: text("to_addr").notNull(),
    replyTo: text("reply_to"),
    subject: text("subject").notNull(),
    bodyText: text("body_text").notNull(),
    messageId: text("message_id").notNull(),
    status: text("status").notNull().default("sending"), // sending | sent | failed | bounced
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("email_log_dedupe_uq").on(t.dedupeKey),
    index("email_log_message_id_idx").on(t.messageId),
    index("email_log_event_idx").on(t.eventId),
  ],
);

export const inboundMessages = pgTable(
  "inbound_messages",
  {
    id: serial("id").primaryKey(),
    dedupeKey: text("dedupe_key").notNull(), // imap:<uidvalidity>:<uid> | test:<uuid>
    source: text("source").notNull(), // email | test
    messageId: text("message_id"),
    fromAddr: text("from_addr"),
    toAddrs: text("to_addrs"),
    subject: text("subject"),
    inReplyTo: text("in_reply_to"),
    references: text("references_hdr"),
    rawText: text("raw_text"),
    cleanedText: text("cleaned_text"),
    eventId: integer("event_id"),
    guestId: integer("guest_id"),
    matchedBy: text("matched_by"), // plus_tag | in_reply_to | sender | test
    kind: text("kind").notNull().default("reply"), // reply | bounce | auto_reply | unmatched | late | self
    status: text("status").notNull().default("received"), // received | processed | queued_for_ai | ignored
    result: jsonb("result"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("inbound_dedupe_uq").on(t.dedupeKey),
    index("inbound_message_id_idx").on(t.messageId),
    index("inbound_status_idx").on(t.status),
  ],
);

export const unmatchedInbound = pgTable("unmatched_inbound", {
  id: serial("id").primaryKey(),
  inboundId: integer("inbound_id").notNull(),
  fromAddr: text("from_addr"),
  subject: text("subject"),
  snippet: text("snippet"),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiCalls = pgTable(
  "ai_calls",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id"),
    guestId: integer("guest_id"),
    inboundId: integer("inbound_id"),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    costInr: real("cost_inr").notNull().default(0),
    cached: boolean("cached").notNull().default(false),
    ok: boolean("ok").notNull().default(true),
    error: text("error"),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_calls_event_idx").on(t.eventId)],
);

export const aiCache = pgTable("ai_cache", {
  key: text("key").primaryKey(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const activity = pgTable(
  "activity",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id").notNull(),
    guestId: integer("guest_id"),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_event_idx").on(t.eventId)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Event = typeof events.$inferSelect;
export type Guest = typeof guests.$inferSelect;
export type EmailLog = typeof emailLog.$inferSelect;
export type Upload = typeof uploads.$inferSelect;
export type Inbound = typeof inboundMessages.$inferSelect;
