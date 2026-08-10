-- Servatjoo mode: the queue of emoji waiting to rain on somebody's wall.
--
-- A QUEUE, not a log. Rows exist between the throw and the moment the recipient
-- claims them; claiming deletes them. Keeping them would turn a bit of fun into
-- a permanent record of who threw what at whom — a different feature, and one
-- nobody asked for.
--
-- The moderation SETTINGS are not here: all four live in the settings registry
-- and are stored as ordinary rows in "Setting", so they inherit its validation,
-- its audit trail and its admin screen without a second mechanism.

CREATE TABLE "EmojiBurst" (
    "id"          UUID         NOT NULL DEFAULT uuidv7(),
    "recipientId" UUID         NOT NULL,
    "senderId"    UUID         NOT NULL,
    -- A single grapheme. Bounded so the field cannot become an unmoderated
    -- message channel with no message box.
    "emoji"       VARCHAR(32)  NOT NULL,
    "createdAt"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmojiBurst_pkey" PRIMARY KEY ("id")
);

-- The only query there is: everything waiting for one person, oldest first.
CREATE INDEX "EmojiBurst_recipientId_createdAt_idx"
    ON "EmojiBurst" ("recipientId", "createdAt");

-- CASCADE on both sides: a queued throw is meaningless once either party is
-- gone, and leaving orphans would keep a departed colleague's name in somebody
-- else's rain.
ALTER TABLE "EmojiBurst"
    ADD CONSTRAINT "EmojiBurst_recipientId_fkey"
    FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmojiBurst"
    ADD CONSTRAINT "EmojiBurst_senderId_fkey"
    FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
