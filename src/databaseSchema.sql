CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    phone TEXT NOT NULL CHECK (length(trim(phone)) > 0),
    deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS computers (
    id INTEGER PRIMARY KEY,
    number INTEGER NOT NULL CHECK (number > 0),
    status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'занят')),
    deleted_at TEXT
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS computers_number
    ON computers(number) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS tariffs (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    price_per_hour REAL NOT NULL CHECK (price_per_hour > 0),
    deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    client INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    computer INTEGER NOT NULL REFERENCES computers(id) ON DELETE RESTRICT,
    tariff INTEGER NOT NULL REFERENCES tariffs(id) ON DELETE RESTRICT,
    start_time TEXT NOT NULL,
    end_time TEXT,
    deleted_at TEXT,
    CHECK (end_time IS NULL OR end_time > start_time)
) STRICT;

CREATE INDEX IF NOT EXISTS sessions_client ON sessions(client);
CREATE INDEX IF NOT EXISTS sessions_computer ON sessions(computer, start_time);
CREATE INDEX IF NOT EXISTS sessions_tariff ON sessions(tariff);
