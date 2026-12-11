function raises(name: string, change: string, counters: readonly Counter[]) {
    const names = counters.map((counter) => `'${counter}'`).join(', ')
    return `CREATE TRIGGER ${name} AFTER ${change}
        BEGIN UPDATE counters SET value = value + 1 WHERE name IN (${names}); END`
}

const MIGRATIONS: readonly (readonly string[])[] = [
    [
        `CREATE TABLE threads (
            id INTEGER PRIMARY KEY,
            mailbox TEXT NOT NULL CHECK (mailbox IN ('inbox', 'archive', 'trash')),
            subject TEXT NOT NULL,
            snippet TEXT NOT NULL DEFAULT '',
            latest_at INTEGER NOT NULL,
            last_sent_at INTEGER,
            message_count INTEGER NOT NULL DEFAULT 0,
            unread_count INTEGER NOT NULL DEFAULT 0,
            starred INTEGER NOT NULL DEFAULT 0,
            has_attachments INTEGER NOT NULL DEFAULT 0,
            participants TEXT NOT NULL DEFAULT '[]',
            own_address TEXT NOT NULL,
            trashed_at INTEGER
        ) STRICT`,
        'CREATE INDEX threads_mailbox ON threads (mailbox, latest_at)',
        'CREATE INDEX threads_address ON threads (own_address, mailbox, latest_at)',
        'CREATE INDEX threads_starred ON threads (latest_at) WHERE starred = 1',
        'CREATE INDEX threads_sent ON threads (last_sent_at) WHERE last_sent_at IS NOT NULL',
        'CREATE INDEX threads_trashed ON threads (trashed_at) WHERE trashed_at IS NOT NULL',
        'CREATE INDEX threads_unread ON threads (mailbox) WHERE unread_count > 0',
        `CREATE TABLE messages (
            id INTEGER PRIMARY KEY,
            thread_id INTEGER NOT NULL,
            direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
            dedupe_key TEXT NOT NULL UNIQUE,
            message_id TEXT,
            in_reply_to TEXT,
            refs TEXT,
            from_name TEXT NOT NULL,
            from_address TEXT NOT NULL,
            to_list TEXT NOT NULL,
            cc_list TEXT NOT NULL,
            bcc_list TEXT NOT NULL,
            reply_to_list TEXT NOT NULL,
            envelope_to TEXT NOT NULL,
            subject TEXT NOT NULL,
            snippet TEXT NOT NULL DEFAULT '',
            date INTEGER NOT NULL,
            size INTEGER NOT NULL,
            read INTEGER NOT NULL,
            auth TEXT,
            list_unsubscribe TEXT,
            raw_key TEXT,
            body TEXT NOT NULL CHECK (body IN ('pending', 'html', 'text', 'failed')),
            process_attempts INTEGER NOT NULL DEFAULT 0,
            stored_bytes INTEGER NOT NULL DEFAULT 0
        ) STRICT`,
        'CREATE INDEX messages_thread ON messages (thread_id, date)',
        "CREATE INDEX messages_pending ON messages (id) WHERE body = 'pending'",
        `CREATE TABLE attachments (
            id INTEGER PRIMARY KEY,
            message_id INTEGER NOT NULL,
            filename TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size INTEGER NOT NULL,
            content_id TEXT,
            inline INTEGER NOT NULL,
            r2_key TEXT NOT NULL
        ) STRICT`,
        'CREATE INDEX attachments_message ON attachments (message_id)',
        `CREATE VIRTUAL TABLE messages_fts USING fts5(
            subject, people, body,
            content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2'
        )`,
        `CREATE TABLE devices (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
            push_token TEXT,
            push_preview INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            last_seen_at INTEGER NOT NULL
        ) STRICT`,
        'CREATE TABLE enrollments (secret_hash TEXT PRIMARY KEY, used_at INTEGER NOT NULL) STRICT',
        `CREATE TABLE outbox (
            idempotency_key TEXT PRIMARY KEY,
            status TEXT NOT NULL CHECK (status IN ('sending', 'sent')),
            message_id INTEGER,
            thread_id INTEGER,
            updated_at INTEGER NOT NULL
        ) STRICT`,
        `CREATE TABLE uploads (
            id TEXT PRIMARY KEY,
            size INTEGER NOT NULL,
            created_at INTEGER NOT NULL
        ) STRICT`,
        `CREATE TABLE contacts (
            address TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            sent_count INTEGER NOT NULL DEFAULT 0,
            last_at INTEGER NOT NULL
        ) STRICT`,
        'CREATE TABLE deletions (r2_key TEXT PRIMARY KEY) STRICT',
        'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT',
        'CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT',
    ],
    [
        `CREATE TABLE threads_next (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            mailbox TEXT NOT NULL CHECK (mailbox IN ('inbox', 'archive', 'trash')),
            subject TEXT NOT NULL,
            snippet TEXT NOT NULL DEFAULT '',
            latest_at INTEGER NOT NULL,
            last_sent_at INTEGER,
            message_count INTEGER NOT NULL DEFAULT 0,
            unread_count INTEGER NOT NULL DEFAULT 0,
            starred INTEGER NOT NULL DEFAULT 0,
            has_attachments INTEGER NOT NULL DEFAULT 0,
            participants TEXT NOT NULL DEFAULT '[]',
            own_address TEXT NOT NULL,
            trashed_at INTEGER
        ) STRICT`,
        'INSERT INTO threads_next (id, mailbox, subject, snippet, latest_at, last_sent_at, message_count, unread_count, starred, has_attachments, participants, own_address, trashed_at) SELECT id, mailbox, subject, snippet, latest_at, last_sent_at, message_count, unread_count, starred, has_attachments, participants, own_address, trashed_at FROM threads',
        'DROP TABLE threads',
        'ALTER TABLE threads_next RENAME TO threads',
        'CREATE INDEX threads_mailbox ON threads (mailbox, latest_at)',
        'CREATE INDEX threads_address ON threads (own_address, mailbox, latest_at)',
        'CREATE INDEX threads_starred ON threads (latest_at) WHERE starred = 1',
        'CREATE INDEX threads_sent ON threads (last_sent_at) WHERE last_sent_at IS NOT NULL',
        'CREATE INDEX threads_trashed ON threads (trashed_at) WHERE trashed_at IS NOT NULL',
        'CREATE INDEX threads_unread ON threads (mailbox) WHERE unread_count > 0',
        `CREATE TABLE messages_next (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            thread_id INTEGER NOT NULL,
            direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
            dedupe_key TEXT NOT NULL UNIQUE,
            message_id TEXT,
            in_reply_to TEXT,
            refs TEXT,
            from_name TEXT NOT NULL,
            from_address TEXT NOT NULL,
            to_list TEXT NOT NULL,
            cc_list TEXT NOT NULL,
            bcc_list TEXT NOT NULL,
            reply_to_list TEXT NOT NULL,
            envelope_to TEXT NOT NULL,
            subject TEXT NOT NULL,
            snippet TEXT NOT NULL DEFAULT '',
            date INTEGER NOT NULL,
            size INTEGER NOT NULL,
            read INTEGER NOT NULL,
            auth TEXT,
            list_unsubscribe TEXT,
            raw_key TEXT,
            body TEXT NOT NULL CHECK (body IN ('pending', 'html', 'text', 'failed')),
            process_attempts INTEGER NOT NULL DEFAULT 0,
            stored_bytes INTEGER NOT NULL DEFAULT 0
        ) STRICT`,
        'INSERT INTO messages_next (id, thread_id, direction, dedupe_key, message_id, in_reply_to, refs, from_name, from_address, to_list, cc_list, bcc_list, reply_to_list, envelope_to, subject, snippet, date, size, read, auth, list_unsubscribe, raw_key, body, process_attempts, stored_bytes) SELECT id, thread_id, direction, dedupe_key, message_id, in_reply_to, refs, from_name, from_address, to_list, cc_list, bcc_list, reply_to_list, envelope_to, subject, snippet, date, size, read, auth, list_unsubscribe, raw_key, body, process_attempts, stored_bytes FROM messages',
        'DROP TABLE messages',
        'ALTER TABLE messages_next RENAME TO messages',
        'CREATE INDEX messages_thread ON messages (thread_id, date)',
        "CREATE INDEX messages_pending ON messages (id) WHERE body = 'pending'",
        `CREATE TABLE attachments_next (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            message_id INTEGER NOT NULL,
            filename TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size INTEGER NOT NULL,
            content_id TEXT,
            inline INTEGER NOT NULL,
            r2_key TEXT NOT NULL
        ) STRICT`,
        'INSERT INTO attachments_next (id, message_id, filename, mime_type, size, content_id, inline, r2_key) SELECT id, message_id, filename, mime_type, size, content_id, inline, r2_key FROM attachments',
        'DROP TABLE attachments',
        'ALTER TABLE attachments_next RENAME TO attachments',
        'CREATE INDEX attachments_message ON attachments (message_id)',
    ],
    [
        `CREATE TABLE users (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
            created_at INTEGER NOT NULL
        ) STRICT`,
        `CREATE TABLE user_addresses (
            user_id TEXT NOT NULL,
            address TEXT NOT NULL,
            PRIMARY KEY (user_id, address)
        ) STRICT`,
        'CREATE INDEX user_addresses_address ON user_addresses (address)',
        "INSERT INTO users (id, name, role, created_at) VALUES (lower(hex(randomblob(16))), '', 'owner', CAST(strftime('%s', 'now') AS INTEGER) * 1000)",
        `CREATE TABLE devices_next (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            name TEXT NOT NULL,
            platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
            push_token TEXT,
            push_preview INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            last_seen_at INTEGER NOT NULL
        ) STRICT`,
        'INSERT INTO devices_next (id, user_id, name, platform, push_token, push_preview, created_at, last_seen_at) SELECT id, (SELECT id FROM users), name, platform, push_token, push_preview, created_at, last_seen_at FROM devices',
        'DROP TABLE devices',
        'ALTER TABLE devices_next RENAME TO devices',
        'CREATE INDEX devices_user ON devices (user_id)',
        `CREATE TABLE codes (
            hash TEXT PRIMARY KEY,
            kind TEXT NOT NULL CHECK (kind IN ('link', 'invite', 'pairing')),
            user_id TEXT,
            secret_hash TEXT UNIQUE,
            name TEXT,
            platform TEXT,
            created_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            used_at INTEGER
        ) STRICT`,
        `UPDATE threads SET own_address =
            substr(own_address, 1, instr(own_address, '+') - 1) || substr(own_address, instr(own_address, '@'))
         WHERE instr(substr(own_address, 1, instr(own_address, '@') - 1), '+') > 1`,
        `UPDATE messages SET dedupe_key = dedupe_key || '|' ||
            COALESCE((SELECT own_address FROM threads WHERE threads.id = messages.thread_id), '')
         WHERE dedupe_key LIKE 'id:%'`,
        'CREATE TABLE own_addresses (address TEXT PRIMARY KEY) STRICT',
        'INSERT OR IGNORE INTO own_addresses (address) SELECT DISTINCT own_address FROM threads',
        `CREATE TABLE contacts_next (
            own_address TEXT NOT NULL,
            address TEXT NOT NULL,
            name TEXT NOT NULL,
            sent_count INTEGER NOT NULL DEFAULT 0,
            last_at INTEGER NOT NULL,
            PRIMARY KEY (own_address, address)
        ) STRICT`,
        "INSERT INTO contacts_next (own_address, address, name, sent_count, last_at) SELECT '', address, name, sent_count, last_at FROM contacts",
        'DROP TABLE contacts',
        'ALTER TABLE contacts_next RENAME TO contacts',
        `CREATE TABLE labels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            name TEXT NOT NULL,
            color TEXT NOT NULL CHECK (color IN ('gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple')),
            created_at INTEGER NOT NULL
        ) STRICT`,
        'CREATE INDEX labels_user ON labels (user_id)',
        `CREATE TABLE thread_labels (
            label_id INTEGER NOT NULL,
            thread_id INTEGER NOT NULL,
            PRIMARY KEY (label_id, thread_id)
        ) STRICT, WITHOUT ROWID`,
        'CREATE INDEX thread_labels_thread ON thread_labels (thread_id)',
        `CREATE TABLE drafts (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            rev INTEGER NOT NULL,
            thread_id INTEGER,
            content TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        ) STRICT`,
        'CREATE INDEX drafts_user ON drafts (user_id, updated_at)',
        'ALTER TABLE uploads ADD COLUMN user_id TEXT',
        `CREATE TABLE recipient_checks (
            own_address TEXT NOT NULL,
            address TEXT NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('refused', 'delivered')),
            checked_at INTEGER NOT NULL,
            PRIMARY KEY (own_address, address)
        ) STRICT, WITHOUT ROWID`,
        `CREATE TABLE webhooks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url TEXT NOT NULL,
            secret TEXT NOT NULL,
            addresses TEXT NOT NULL,
            include_text INTEGER NOT NULL,
            enabled INTEGER NOT NULL,
            disabled_reason TEXT,
            created_at INTEGER NOT NULL
        ) STRICT`,
        `CREATE TABLE webhook_deliveries (
            id TEXT PRIMARY KEY,
            webhook_id INTEGER NOT NULL,
            type TEXT NOT NULL,
            body TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('pending', 'delivered', 'failed')),
            attempts INTEGER NOT NULL,
            next_attempt_at INTEGER,
            last_attempt_at INTEGER,
            last_status INTEGER,
            last_answer TEXT
        ) STRICT`,
        'CREATE INDEX webhook_deliveries_list ON webhook_deliveries (webhook_id, created_at)',
        'CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_attempt_at) WHERE next_attempt_at IS NOT NULL',
    ],
    [
        'CREATE TABLE addresses (address TEXT PRIMARY KEY NOT NULL, added_at INTEGER NOT NULL) STRICT',
        `INSERT OR IGNORE INTO addresses (address, added_at)
         SELECT address, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM own_addresses
         UNION SELECT address, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM user_addresses`,
        `INSERT OR IGNORE INTO addresses (address, added_at)
         SELECT lower(trim(value)), CAST(strftime('%s', 'now') AS INTEGER) * 1000
         FROM json_each(
             (SELECT value FROM settings WHERE key = 'app' AND json_valid(value)),
             '$.addresses'
         )
         WHERE type = 'text'`,
        'DROP TABLE own_addresses',
    ],
    [
        'CREATE TABLE copy_refusals (address TEXT PRIMARY KEY NOT NULL, refused_at INTEGER NOT NULL) STRICT',
    ],
    [
        'ALTER TABLE users ADD COLUMN username TEXT',
        'ALTER TABLE users ADD COLUMN password_salt TEXT',
        'ALTER TABLE users ADD COLUMN password_rounds INTEGER',
        'ALTER TABLE users ADD COLUMN password_hash TEXT',
        'CREATE UNIQUE INDEX users_username ON users (username)',
        `CREATE TABLE login_failures (
            key TEXT PRIMARY KEY NOT NULL,
            count INTEGER NOT NULL,
            last_at INTEGER NOT NULL,
            blocked_until INTEGER NOT NULL
        ) STRICT`,
    ],
    [
        "ALTER TABLE drafts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'personal' CHECK (visibility IN ('personal', 'public'))",
        "ALTER TABLE drafts ADD COLUMN from_address TEXT NOT NULL DEFAULT ''",
        "UPDATE drafts SET from_address = lower(trim(json_extract(content, '$.from.address')))",
        `UPDATE drafts SET from_address =
            substr(from_address, 1, instr(from_address, '+') - 1) || substr(from_address, instr(from_address, '@'))
         WHERE instr(substr(from_address, 1, instr(from_address, '@') - 1), '+') > 1`,
    ],
    [
        `CREATE VIRTUAL TABLE people_fts USING fts5(
            sender, recipients,
            content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2'
        )`,
        `INSERT INTO people_fts (rowid, sender, recipients)
         SELECT id, from_name || ' ' || from_address, trim(
             coalesce((SELECT group_concat(json_extract(value, '$.name') || ' ' || json_extract(value, '$.address'), ' ')
                       FROM json_each(messages.to_list)), '') || ' ' ||
             coalesce((SELECT group_concat(json_extract(value, '$.name') || ' ' || json_extract(value, '$.address'), ' ')
                       FROM json_each(messages.cc_list)), '') || ' ' ||
             coalesce((SELECT group_concat(json_extract(value, '$.name') || ' ' || json_extract(value, '$.address'), ' ')
                       FROM json_each(messages.bcc_list)), ''))
         FROM messages`,
    ],
    [
        "INSERT OR IGNORE INTO counters (name, value) VALUES ('changes', 0), ('draft_changes', 0)",
        ...['threads', 'attachments', 'thread_labels', 'labels', 'addresses'].flatMap((table) => [
            raises(`${table}_insert`, `INSERT ON ${table}`, ['changes']),
            raises(`${table}_update`, `UPDATE ON ${table}`, ['changes']),
            raises(`${table}_delete`, `DELETE ON ${table}`, ['changes']),
        ]),
        raises('messages_insert', 'INSERT ON messages', ['changes']),
        raises(
            'messages_update',
            `UPDATE OF thread_id, direction, message_id, from_name, from_address, to_list, cc_list,
                bcc_list, reply_to_list, subject, snippet, date, size, read, auth, list_unsubscribe,
                body ON messages`,
            ['changes']
        ),
        raises('messages_delete', 'DELETE ON messages', ['changes']),
        raises('user_addresses_insert', 'INSERT ON user_addresses', ['changes', 'draft_changes']),
        raises('user_addresses_update', 'UPDATE ON user_addresses', ['changes', 'draft_changes']),
        raises('user_addresses_delete', 'DELETE ON user_addresses', ['changes', 'draft_changes']),
        raises('users_role', 'UPDATE OF role ON users', ['changes', 'draft_changes']),
        raises('users_name', 'UPDATE OF name, username ON users', ['draft_changes']),
        raises('users_delete', 'DELETE ON users', ['draft_changes']),
        raises('drafts_insert', 'INSERT ON drafts', ['draft_changes']),
        raises('drafts_update', 'UPDATE ON drafts', ['draft_changes']),
        raises('drafts_delete', 'DELETE ON drafts', ['draft_changes']),
    ],
    [
        `CREATE TABLE writes (
            r2_key TEXT PRIMARY KEY NOT NULL,
            content TEXT NOT NULL,
            content_type TEXT NOT NULL
        ) STRICT`,
    ],
    ['ALTER TABLE messages ADD COLUMN process_at INTEGER NOT NULL DEFAULT 0'],
    ['ALTER TABLE devices ADD COLUMN push_excerpt INTEGER NOT NULL DEFAULT 1'],
]

export const SCHEMA_VERSION = MIGRATIONS.length

// A row holds at most 2 MB, so a text that one keeps stays below that
export const MAX_ROW_TEXT_BYTES = 1_900_000

export function migrate(storage: DurableObjectStorage) {
    const { sql } = storage
    sql.exec(
        'CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT'
    )
    const applied = sql
        .exec<{ version: number | null }>('SELECT MAX(version) AS version FROM migrations')
        .one().version
    MIGRATIONS.forEach((statements, index) => {
        const version = index + 1
        if (version <= (applied ?? 0)) return
        storage.transactionSync(() => {
            for (const statement of statements) sql.exec(statement)
            sql.exec(
                'INSERT INTO migrations (version, applied_at) VALUES (?, ?)',
                version,
                Date.now()
            )
        })
    })
}

export type Counter = 'r2_bytes' | 'housekept_at' | 'changes' | 'draft_changes' | 'welcomed_at'

export function readCounter(sql: SqlStorage, name: Counter) {
    const [row] = sql
        .exec<{ value: number }>('SELECT value FROM counters WHERE name = ?', name)
        .toArray()
    return row?.value ?? 0
}

export function addToCounter(sql: SqlStorage, name: Counter, delta: number) {
    if (delta === 0) return
    sql.exec(
        `INSERT INTO counters (name, value) VALUES (?, ?)
         ON CONFLICT(name) DO UPDATE SET value = value + excluded.value`,
        name,
        delta
    )
}

export function setCounter(sql: SqlStorage, name: Counter, value: number) {
    sql.exec(
        'INSERT INTO counters (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value',
        name,
        value
    )
}

// one key at a time: all the keys of a large deletion can be more than a value may hold
export function queueDeletions(sql: SqlStorage, keys: readonly string[]) {
    for (const key of keys) {
        sql.exec('INSERT OR IGNORE INTO deletions (r2_key) VALUES (?)', key)
        sql.exec('DELETE FROM writes WHERE r2_key = ?', key)
    }
}

// one JSON parameter instead of one per id: the number of bound parameters is limited
export function jsonIds(ids: readonly (number | string)[]) {
    return JSON.stringify(ids.map(Number))
}
