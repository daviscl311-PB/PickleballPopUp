CREATE TABLE IF NOT EXISTS Users (
    UID SERIAL PRIMARY KEY,
    Username VARCHAR(50) UNIQUE NOT NULL,
    Email VARCHAR(255),
        PinHash TEXT,
    CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE Users
ADD COLUMN IF NOT EXISTS PinHash TEXT;

ALTER TABLE Users
ADD COLUMN IF NOT EXISTS PhoneNumber VARCHAR(20),
ADD COLUMN IF NOT EXISTS SmsOptIn BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS SmsOptedInAt TIMESTAMP,
ADD COLUMN IF NOT EXISTS SmsOptedOutAt TIMESTAMP;

CREATE TABLE IF NOT EXISTS Games (
    GID SERIAL PRIMARY KEY,
    GameTime TIMESTAMP NOT NULL,
    Location VARCHAR(255),
    Status VARCHAR(20) DEFAULT 'scheduled' CHECK (Status IN ('scheduled', 'in_progress', 'completed')),
    Type TEXT,
    CreatedBy TEXT,
    StartedAt TIMESTAMP,
    EndedAt TIMESTAMP
);

CREATE TABLE IF NOT EXISTS GamePlayers (
    GID INTEGER REFERENCES Games(GID) ON DELETE CASCADE,
    UID INTEGER REFERENCES Users(UID) ON DELETE CASCADE,
    Team INTEGER,
    Score INTEGER,
    IsWinner BOOLEAN,
    PRIMARY KEY (GID, UID)
);

CREATE TABLE IF NOT EXISTS SubGames (
    SGID SERIAL PRIMARY KEY,
    GID INTEGER NOT NULL REFERENCES Games(GID) ON DELETE CASCADE,
    Team1Score INTEGER,
    Team2Score INTEGER,
    CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    StartedAt TIMESTAMP,
    EndedAt TIMESTAMP,
    Status VARCHAR(20) DEFAULT 'not_started'
);

-- Only completed games are official results. Keep uncounted games for court rotation.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'subgames'::regclass AND conname = 'subgames_play_status') THEN
    ALTER TABLE SubGames DROP CONSTRAINT IF EXISTS subgames_status_check;
    ALTER TABLE SubGames ADD CONSTRAINT subgames_play_status
      CHECK (Status IN ('not_started', 'in_progress', 'completed', 'uncounted'));
  END IF;
END $$;

ALTER TABLE SubGames ADD COLUMN IF NOT EXISTS DurationMinutes INTEGER DEFAULT 15;
ALTER TABLE SubGames ADD COLUMN IF NOT EXISTS Opening JSONB;
ALTER TABLE SubGames ADD COLUMN IF NOT EXISTS Projection JSONB;

CREATE TABLE IF NOT EXISTS SubGamePlayers (
    SGID INTEGER REFERENCES SubGames(SGID) ON DELETE CASCADE,
    UID INTEGER REFERENCES Users(UID) ON DELETE CASCADE,
    Team INTEGER,
    IsWinner BOOLEAN,
    PRIMARY KEY (SGID, UID)
);

CREATE TABLE IF NOT EXISTS Conversations (
    CID SERIAL PRIMARY KEY,
    CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ConversationParticipants (
    CID INTEGER REFERENCES Conversations(CID),
    UID INTEGER REFERENCES Users(UID),
    PRIMARY KEY (CID, UID)
);

CREATE TABLE IF NOT EXISTS Messages (
    MessageID SERIAL PRIMARY KEY,
    CID INTEGER NOT NULL REFERENCES Conversations(CID),
    SenderUID INTEGER NOT NULL REFERENCES Users(UID),
    Content TEXT NOT NULL,
    SentAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);


-- SMS scheduling: admin role, sessions, per-event player status, text log
ALTER TABLE Users ADD COLUMN IF NOT EXISTS IsAdmin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS Sessions (
    Token TEXT PRIMARY KEY,
    UID INTEGER NOT NULL REFERENCES Users(UID) ON DELETE CASCADE,
    CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Status: queued | invited | joined | declined | selected | not_selected
ALTER TABLE GamePlayers ADD COLUMN IF NOT EXISTS Status VARCHAR(20) NOT NULL DEFAULT 'joined';
ALTER TABLE GamePlayers ADD COLUMN IF NOT EXISTS InviteSendAt TIMESTAMP;
ALTER TABLE GamePlayers ADD COLUMN IF NOT EXISTS InviteNote TEXT;
ALTER TABLE Games ADD COLUMN IF NOT EXISTS ReminderSentAt TIMESTAMP;

CREATE TABLE IF NOT EXISTS SmsLog (
    ID SERIAL PRIMARY KEY,
    UID INTEGER REFERENCES Users(UID) ON DELETE SET NULL,
    Username TEXT,
    GID INTEGER REFERENCES Games(GID) ON DELETE SET NULL,
    Kind VARCHAR(20) NOT NULL,
    Direction VARCHAR(3) NOT NULL DEFAULT 'out',
    Body TEXT,
    Status VARCHAR(20),
    Error TEXT,
    CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Weekly availability: Sunday blast asks which days (Mon-Fri) players can play; replies are stored per week.
CREATE TABLE IF NOT EXISTS Settings (
    Key VARCHAR(40) PRIMARY KEY,
    Value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS WeeklyPolls (
    WeekStart DATE PRIMARY KEY,           -- the Monday of the week being scheduled
    SentAt TIMESTAMP NOT NULL DEFAULT NOW(),
    CutoffAt TIMESTAMP NOT NULL           -- replies after this are kept but marked late
);

CREATE TABLE IF NOT EXISTS Availability (
    WeekStart DATE NOT NULL,
    UID INTEGER NOT NULL REFERENCES Users(UID) ON DELETE CASCADE,
    Days VARCHAR(20) NOT NULL DEFAULT '',   -- e.g. '1,3,5' (1 = Monday)
    Status VARCHAR(10) NOT NULL,            -- days | none | unclear | manual
    Raw TEXT,
    Late BOOLEAN NOT NULL DEFAULT FALSE,
    NotifiedDays VARCHAR(20) NOT NULL DEFAULT '', -- days the player was last told they are confirmed for
    UpdatedAt TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (WeekStart, UID)
);

-- A confirmed day becomes a normal event, so reminders, the calendar and scorekeeping all work on it.
-- Reminder to players who have not answered the weekly question (sent once, shortly before the cutoff).
ALTER TABLE WeeklyPolls ADD COLUMN IF NOT EXISTS NudgeSentAt TIMESTAMP;
-- The weekly results text: one row per week, so it goes out once.
CREATE TABLE IF NOT EXISTS WeeklySummaries (
    WeekStart DATE PRIMARY KEY,           -- the Monday of the week the results are for
    SentAt TIMESTAMP NOT NULL DEFAULT NOW()
);
ALTER TABLE Games ADD COLUMN IF NOT EXISTS PollWeek DATE;
ALTER TABLE Games ADD COLUMN IF NOT EXISTS PollDay SMALLINT;

-- Position of a player within their team (0, 1), so results read "Wells & Garrett" in the order they were entered.
ALTER TABLE SubGamePlayers ADD COLUMN IF NOT EXISTS Seat SMALLINT;
