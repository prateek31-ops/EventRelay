
BEGIN;

-- Create a legacy workspace for existing data
INSERT INTO "Workspace" (
    "id",
    "name",
    "isDemo",
    "createdAt"
)
VALUES (
    '00000000-0000-4000-8000-000000000001',
    'Legacy Workspace',
    false,
    CURRENT_TIMESTAMP
);

-- Add nullable workspace columns
ALTER TABLE "Destination"
ADD COLUMN "workspaceId" TEXT;

ALTER TABLE "Event"
ADD COLUMN "workspaceId" TEXT;

-- Assign existing destinations to the legacy workspace
UPDATE "Destination"
SET "workspaceId" = '00000000-0000-4000-8000-000000000001'
WHERE "workspaceId" IS NULL;

-- Assign existing events to the legacy workspace
UPDATE "Event"
SET "workspaceId" = '00000000-0000-4000-8000-000000000001'
WHERE "workspaceId" IS NULL;

-- Make workspace ownership mandatory
ALTER TABLE "Destination"
ALTER COLUMN "workspaceId" SET NOT NULL;

ALTER TABLE "Event"
ALTER COLUMN "workspaceId" SET NOT NULL;

-- Remove old global unique indexes
DROP INDEX "Destination_url_key";

DROP INDEX "Event_sourceEventId_key";

-- Create workspace-specific unique indexes
CREATE UNIQUE INDEX "Destination_workspaceId_url_key"
ON "Destination"("workspaceId", "url");

CREATE INDEX "Event_workspaceId_createdAt_idx"
ON "Event"("workspaceId", "createdAt");

CREATE UNIQUE INDEX "Event_workspaceId_sourceEventId_key"
ON "Event"("workspaceId", "sourceEventId");

-- Add workspace foreign keys
ALTER TABLE "Event"
ADD CONSTRAINT "Event_workspaceId_fkey"
FOREIGN KEY ("workspaceId")
REFERENCES "Workspace"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "Destination"
ADD CONSTRAINT "Destination_workspaceId_fkey"
FOREIGN KEY ("workspaceId")
REFERENCES "Workspace"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

COMMIT;
