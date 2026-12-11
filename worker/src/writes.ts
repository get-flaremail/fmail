const BATCH = 20

export interface QueuedWrite {
    key: string
    content: string
    contentType: string
}

export function queueWrite(sql: SqlStorage, write: QueuedWrite) {
    sql.exec(
        'INSERT OR REPLACE INTO writes (r2_key, content, content_type) VALUES (?, ?, ?)',
        write.key,
        write.content,
        write.contentType
    )
}

export async function writeQueued(sql: SqlStorage, blobs: R2Bucket, write: QueuedWrite) {
    await blobs.put(write.key, write.content, { httpMetadata: { contentType: write.contentType } })
    sql.exec('DELETE FROM writes WHERE r2_key = ?', write.key)
}

export async function flushWrites(sql: SqlStorage, blobs: R2Bucket) {
    const keys = sql
        .exec<{ r2_key: string }>('SELECT r2_key FROM writes ORDER BY rowid LIMIT ?', BATCH)
        .toArray()
    let written = 0
    for (const { r2_key: key } of keys) {
        const [row] = sql
            .exec<{ content: string; content_type: string }>(
                'SELECT content, content_type FROM writes WHERE r2_key = ?',
                key
            )
            .toArray()
        if (!row) continue
        try {
            await writeQueued(sql, blobs, {
                key,
                content: row.content,
                contentType: row.content_type,
            })
            written += 1
        } catch (error) {
            console.error({ event: 'queued_write_failed', key, error: String(error) })
            break
        }
    }
    return written
}

export async function storedText(sql: SqlStorage, blobs: R2Bucket, key: string) {
    const [queued] = sql
        .exec<{ content: string }>('SELECT content FROM writes WHERE r2_key = ?', key)
        .toArray()
    if (queued) return queued.content
    const object = await blobs.get(key)
    return object ? object.text() : null
}
