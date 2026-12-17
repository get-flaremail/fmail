import * as z from 'zod/mini';
export declare const APP_ID = "cloudflare-mail";
export declare const WORKER_VERSION = 17;
export declare const MAX_RECIPIENTS = 50;
export declare const SIGNATURE_LINE = "Sent with FlareMail.app";
export declare const MAX_ATTACHMENTS = 32;
export declare const MAX_MESSAGE_BYTES: number;
export declare const MAX_DRAFTS = 500;
export declare const MINUTE_MS = 60000;
export declare const LINK_MS: number;
export declare const TOUCH_INTERVAL_MS: number;
export declare const ATTACHMENT_LINK_SECONDS: number;
export declare function estimatedMessageBytes(textBytes: number, fileBytes: readonly number[]): number;
export declare function baseAddress(address: string): string;
export declare const threadIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
export declare const messageIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
export declare const attachmentIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">;
export declare const uploadIdSchema: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
export declare const deviceIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "DeviceId", "out">;
export declare const userIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">;
export declare const labelIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">;
export declare const draftIdSchema: z.core.$ZodBranded<z.ZodMiniUUID, "DraftId", "out">;
export declare const mailboxSchema: z.ZodMiniEnum<{
    inbox: "inbox";
    archive: "archive";
    trash: "trash";
}>;
export declare const viewSchema: z.ZodMiniEnum<{
    inbox: "inbox";
    archive: "archive";
    trash: "trash";
    sent: "sent";
    starred: "starred";
    other: "other";
}>;
export declare const MAX_LABELS = 500;
export declare const labelColorSchema: z.ZodMiniEnum<{
    gray: "gray";
    red: "red";
    orange: "orange";
    yellow: "yellow";
    green: "green";
    teal: "teal";
    blue: "blue";
    purple: "purple";
}>;
export declare const labelSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">;
    name: z.ZodMiniString<string>;
    color: z.ZodMiniEnum<{
        gray: "gray";
        red: "red";
        orange: "orange";
        yellow: "yellow";
        green: "green";
        teal: "teal";
        blue: "blue";
        purple: "purple";
    }>;
}, z.core.$strip>;
export declare const labelListSchema: z.ZodMiniObject<{
    labels: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">;
        name: z.ZodMiniString<string>;
        color: z.ZodMiniEnum<{
            gray: "gray";
            red: "red";
            orange: "orange";
            yellow: "yellow";
            green: "green";
            teal: "teal";
            blue: "blue";
            purple: "purple";
        }>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const labelInputSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    color: z.ZodMiniEnum<{
        gray: "gray";
        red: "red";
        orange: "orange";
        yellow: "yellow";
        green: "green";
        teal: "teal";
        blue: "blue";
        purple: "purple";
    }>;
}, z.core.$strip>;
export declare const labelPatchSchema: z.ZodMiniObject<{
    name: z.ZodMiniOptional<z.ZodMiniString<string>>;
    color: z.ZodMiniOptional<z.ZodMiniEnum<{
        gray: "gray";
        red: "red";
        orange: "orange";
        yellow: "yellow";
        green: "green";
        teal: "teal";
        blue: "blue";
        purple: "purple";
    }>>;
}, z.core.$strip>;
export declare const personSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    address: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const participantSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    address: z.ZodMiniString<string>;
    me: z.ZodMiniBoolean<boolean>;
}, z.core.$strip>;
export declare const storedPersonSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    address: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const threadSummarySchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
    mailbox: z.ZodMiniEnum<{
        inbox: "inbox";
        archive: "archive";
        trash: "trash";
    }>;
    subject: z.ZodMiniString<string>;
    snippet: z.ZodMiniString<string>;
    latestAt: z.ZodMiniNumber<number>;
    messageCount: z.ZodMiniNumber<number>;
    unreadCount: z.ZodMiniNumber<number>;
    starred: z.ZodMiniBoolean<boolean>;
    hasAttachments: z.ZodMiniBoolean<boolean>;
    participants: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
        me: z.ZodMiniBoolean<boolean>;
    }, z.core.$strip>>;
    sentTo: z.ZodMiniDefault<z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>>;
    ownAddress: z.ZodMiniString<string>;
    labels: z.ZodMiniDefault<z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">>>;
}, z.core.$strip>;
export declare const threadPageSchema: z.ZodMiniObject<{
    threads: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
        mailbox: z.ZodMiniEnum<{
            inbox: "inbox";
            archive: "archive";
            trash: "trash";
        }>;
        subject: z.ZodMiniString<string>;
        snippet: z.ZodMiniString<string>;
        latestAt: z.ZodMiniNumber<number>;
        messageCount: z.ZodMiniNumber<number>;
        unreadCount: z.ZodMiniNumber<number>;
        starred: z.ZodMiniBoolean<boolean>;
        hasAttachments: z.ZodMiniBoolean<boolean>;
        participants: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
            me: z.ZodMiniBoolean<boolean>;
        }, z.core.$strip>>;
        sentTo: z.ZodMiniDefault<z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>>;
        ownAddress: z.ZodMiniString<string>;
        labels: z.ZodMiniDefault<z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">>>;
    }, z.core.$strip>>;
    nextCursor: z.ZodMiniNullable<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const authResultsSchema: z.ZodMiniObject<{
    spf: z.ZodMiniNullable<z.ZodMiniString<string>>;
    dkim: z.ZodMiniNullable<z.ZodMiniString<string>>;
    dmarc: z.ZodMiniNullable<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const attachmentSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">;
    filename: z.ZodMiniString<string>;
    mimeType: z.ZodMiniString<string>;
    size: z.ZodMiniNumber<number>;
    inline: z.ZodMiniBoolean<boolean>;
    url: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const bodyStateSchema: z.ZodMiniEnum<{
    pending: "pending";
    html: "html";
    text: "text";
    failed: "failed";
}>;
export declare const messageSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
    threadId: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
    direction: z.ZodMiniEnum<{
        out: "out";
        in: "in";
    }>;
    from: z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>;
    to: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    cc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    bcc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    replyTo: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    subject: z.ZodMiniString<string>;
    snippet: z.ZodMiniString<string>;
    date: z.ZodMiniNumber<number>;
    read: z.ZodMiniBoolean<boolean>;
    size: z.ZodMiniNumber<number>;
    auth: z.ZodMiniNullable<z.ZodMiniObject<{
        spf: z.ZodMiniNullable<z.ZodMiniString<string>>;
        dkim: z.ZodMiniNullable<z.ZodMiniString<string>>;
        dmarc: z.ZodMiniNullable<z.ZodMiniString<string>>;
    }, z.core.$strip>>;
    listUnsubscribe: z.ZodMiniNullable<z.ZodMiniString<string>>;
    body: z.ZodMiniEnum<{
        pending: "pending";
        html: "html";
        text: "text";
        failed: "failed";
    }>;
    attachments: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">;
        filename: z.ZodMiniString<string>;
        mimeType: z.ZodMiniString<string>;
        size: z.ZodMiniNumber<number>;
        inline: z.ZodMiniBoolean<boolean>;
        url: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    rfcMessageId: z.ZodMiniNullable<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const threadDetailSchema: z.ZodMiniObject<{
    thread: z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
        mailbox: z.ZodMiniEnum<{
            inbox: "inbox";
            archive: "archive";
            trash: "trash";
        }>;
        subject: z.ZodMiniString<string>;
        snippet: z.ZodMiniString<string>;
        latestAt: z.ZodMiniNumber<number>;
        messageCount: z.ZodMiniNumber<number>;
        unreadCount: z.ZodMiniNumber<number>;
        starred: z.ZodMiniBoolean<boolean>;
        hasAttachments: z.ZodMiniBoolean<boolean>;
        participants: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
            me: z.ZodMiniBoolean<boolean>;
        }, z.core.$strip>>;
        sentTo: z.ZodMiniDefault<z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>>;
        ownAddress: z.ZodMiniString<string>;
        labels: z.ZodMiniDefault<z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">>>;
    }, z.core.$strip>;
    messages: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
        threadId: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
        direction: z.ZodMiniEnum<{
            out: "out";
            in: "in";
        }>;
        from: z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>;
        to: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        cc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        bcc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        replyTo: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        subject: z.ZodMiniString<string>;
        snippet: z.ZodMiniString<string>;
        date: z.ZodMiniNumber<number>;
        read: z.ZodMiniBoolean<boolean>;
        size: z.ZodMiniNumber<number>;
        auth: z.ZodMiniNullable<z.ZodMiniObject<{
            spf: z.ZodMiniNullable<z.ZodMiniString<string>>;
            dkim: z.ZodMiniNullable<z.ZodMiniString<string>>;
            dmarc: z.ZodMiniNullable<z.ZodMiniString<string>>;
        }, z.core.$strip>>;
        listUnsubscribe: z.ZodMiniNullable<z.ZodMiniString<string>>;
        body: z.ZodMiniEnum<{
            pending: "pending";
            html: "html";
            text: "text";
            failed: "failed";
        }>;
        attachments: z.ZodMiniArray<z.ZodMiniObject<{
            id: z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">;
            filename: z.ZodMiniString<string>;
            mimeType: z.ZodMiniString<string>;
            size: z.ZodMiniNumber<number>;
            inline: z.ZodMiniBoolean<boolean>;
            url: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        rfcMessageId: z.ZodMiniNullable<z.ZodMiniString<string>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const bodySchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"html">;
    html: z.ZodMiniString<string>;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"text">;
    text: z.ZodMiniString<string>;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"pending">;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"failed">;
}, z.core.$strip>], "kind">;
export declare const threadActionSchema: z.ZodMiniEnum<{
    inbox: "inbox";
    archive: "archive";
    trash: "trash";
    read: "read";
    delete: "delete";
    unread: "unread";
    star: "star";
    unstar: "unstar";
}>;
export declare const labelActionSchema: z.ZodMiniEnum<{
    label: "label";
    unlabel: "unlabel";
}>;
export declare const threadActionRequestSchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    ids: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">>;
    action: z.ZodMiniEnum<{
        inbox: "inbox";
        archive: "archive";
        trash: "trash";
        read: "read";
        delete: "delete";
        unread: "unread";
        star: "star";
        unstar: "unstar";
    }>;
}, z.core.$strip>, z.ZodMiniObject<{
    ids: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">>;
    action: z.ZodMiniEnum<{
        label: "label";
        unlabel: "unlabel";
    }>;
    label: z.core.$ZodBranded<z.ZodMiniString<string>, "LabelId", "out">;
}, z.core.$strip>], "action">;
export declare const sendContextSchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"new">;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"reply">;
    messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"forward">;
    messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
    attachmentIds: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">>;
}, z.core.$strip>], "kind">;
export declare const sendRequestSchema: z.ZodMiniObject<{
    idempotencyKey: z.ZodMiniUUID;
    from: z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>;
    to: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    cc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    bcc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    subject: z.ZodMiniString<string>;
    text: z.ZodMiniString<string>;
    html: z.ZodMiniOptional<z.ZodMiniString<string>>;
    uploads: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
        filename: z.ZodMiniString<string>;
        mimeType: z.ZodMiniString<string>;
        inline: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
    }, z.core.$strip>>;
    context: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"new">;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"reply">;
        messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"forward">;
        messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
        attachmentIds: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">>;
    }, z.core.$strip>], "kind">;
    draftRev: z.ZodMiniOptional<z.ZodMiniInt>;
}, z.core.$strip>;
export declare const sendResultSchema: z.ZodMiniObject<{
    messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
    threadId: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
}, z.core.$strip>;
export declare const draftFileSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
    filename: z.ZodMiniString<string>;
    mimeType: z.ZodMiniString<string>;
    size: z.ZodMiniNumber<number>;
    inline: z.ZodMiniBoolean<boolean>;
}, z.core.$strip>;
export declare const draftContentSchema: z.ZodMiniObject<{
    from: z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>;
    to: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    cc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    bcc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    subject: z.ZodMiniString<string>;
    text: z.ZodMiniString<string>;
    html: z.ZodMiniNullable<z.ZodMiniString<string>>;
    context: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"new">;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"reply">;
        messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"forward">;
        messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
        attachmentIds: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">>;
    }, z.core.$strip>], "kind">;
    files: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
        filename: z.ZodMiniString<string>;
        mimeType: z.ZodMiniString<string>;
        size: z.ZodMiniNumber<number>;
        inline: z.ZodMiniBoolean<boolean>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const draftVisibilitySchema: z.ZodMiniEnum<{
    personal: "personal";
    public: "public";
}>;
export declare const draftAuthorSchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"me">;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"other">;
    name: z.ZodMiniString<string>;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"removed">;
}, z.core.$strip>], "kind">;
export declare const draftSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniUUID, "DraftId", "out">;
    rev: z.ZodMiniNumber<number>;
    updatedAt: z.ZodMiniNumber<number>;
    threadId: z.ZodMiniNullable<z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">>;
    content: z.ZodMiniObject<{
        from: z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>;
        to: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        cc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        bcc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        subject: z.ZodMiniString<string>;
        text: z.ZodMiniString<string>;
        html: z.ZodMiniNullable<z.ZodMiniString<string>>;
        context: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"new">;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"reply">;
            messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"forward">;
            messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
            attachmentIds: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">>;
        }, z.core.$strip>], "kind">;
        files: z.ZodMiniArray<z.ZodMiniObject<{
            id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
            filename: z.ZodMiniString<string>;
            mimeType: z.ZodMiniString<string>;
            size: z.ZodMiniNumber<number>;
            inline: z.ZodMiniBoolean<boolean>;
        }, z.core.$strip>>;
    }, z.core.$strip>;
    visibility: z.ZodMiniDefault<z.ZodMiniEnum<{
        personal: "personal";
        public: "public";
    }>>;
    author: z.ZodMiniDefault<z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"me">;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"other">;
        name: z.ZodMiniString<string>;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"removed">;
    }, z.core.$strip>], "kind">>;
}, z.core.$strip>;
export declare const draftListSchema: z.ZodMiniObject<{
    drafts: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniUUID, "DraftId", "out">;
        rev: z.ZodMiniNumber<number>;
        updatedAt: z.ZodMiniNumber<number>;
        threadId: z.ZodMiniNullable<z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">>;
        content: z.ZodMiniObject<{
            from: z.ZodMiniObject<{
                name: z.ZodMiniString<string>;
                address: z.ZodMiniString<string>;
            }, z.core.$strip>;
            to: z.ZodMiniArray<z.ZodMiniObject<{
                name: z.ZodMiniString<string>;
                address: z.ZodMiniString<string>;
            }, z.core.$strip>>;
            cc: z.ZodMiniArray<z.ZodMiniObject<{
                name: z.ZodMiniString<string>;
                address: z.ZodMiniString<string>;
            }, z.core.$strip>>;
            bcc: z.ZodMiniArray<z.ZodMiniObject<{
                name: z.ZodMiniString<string>;
                address: z.ZodMiniString<string>;
            }, z.core.$strip>>;
            subject: z.ZodMiniString<string>;
            text: z.ZodMiniString<string>;
            html: z.ZodMiniNullable<z.ZodMiniString<string>>;
            context: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
                kind: z.ZodMiniLiteral<"new">;
            }, z.core.$strip>, z.ZodMiniObject<{
                kind: z.ZodMiniLiteral<"reply">;
                messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
            }, z.core.$strip>, z.ZodMiniObject<{
                kind: z.ZodMiniLiteral<"forward">;
                messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
                attachmentIds: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">>;
            }, z.core.$strip>], "kind">;
            files: z.ZodMiniArray<z.ZodMiniObject<{
                id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
                filename: z.ZodMiniString<string>;
                mimeType: z.ZodMiniString<string>;
                size: z.ZodMiniNumber<number>;
                inline: z.ZodMiniBoolean<boolean>;
            }, z.core.$strip>>;
        }, z.core.$strip>;
        visibility: z.ZodMiniDefault<z.ZodMiniEnum<{
            personal: "personal";
            public: "public";
        }>>;
        author: z.ZodMiniDefault<z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"me">;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"other">;
            name: z.ZodMiniString<string>;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"removed">;
        }, z.core.$strip>], "kind">>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const draftSummarySchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniUUID, "DraftId", "out">;
    rev: z.ZodMiniNumber<number>;
    updatedAt: z.ZodMiniNumber<number>;
    threadId: z.ZodMiniNullable<z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">>;
    visibility: z.ZodMiniEnum<{
        personal: "personal";
        public: "public";
    }>;
    author: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"me">;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"other">;
        name: z.ZodMiniString<string>;
    }, z.core.$strip>, z.ZodMiniObject<{
        kind: z.ZodMiniLiteral<"removed">;
    }, z.core.$strip>], "kind">;
    from: z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>;
    to: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    cc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    bcc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    subject: z.ZodMiniString<string>;
    snippet: z.ZodMiniString<string>;
    attachmentCount: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const draftSummaryListSchema: z.ZodMiniObject<{
    drafts: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniUUID, "DraftId", "out">;
        rev: z.ZodMiniNumber<number>;
        updatedAt: z.ZodMiniNumber<number>;
        threadId: z.ZodMiniNullable<z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">>;
        visibility: z.ZodMiniEnum<{
            personal: "personal";
            public: "public";
        }>;
        author: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"me">;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"other">;
            name: z.ZodMiniString<string>;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"removed">;
        }, z.core.$strip>], "kind">;
        from: z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>;
        to: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        cc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        bcc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        subject: z.ZodMiniString<string>;
        snippet: z.ZodMiniString<string>;
        attachmentCount: z.ZodMiniNumber<number>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const draftSaveSchema: z.ZodMiniObject<{
    rev: z.ZodMiniNumber<number>;
    content: z.ZodMiniObject<{
        from: z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>;
        to: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        cc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        bcc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        subject: z.ZodMiniString<string>;
        text: z.ZodMiniString<string>;
        html: z.ZodMiniNullable<z.ZodMiniString<string>>;
        context: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"new">;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"reply">;
            messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
        }, z.core.$strip>, z.ZodMiniObject<{
            kind: z.ZodMiniLiteral<"forward">;
            messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
            attachmentIds: z.ZodMiniArray<z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">>;
        }, z.core.$strip>], "kind">;
        files: z.ZodMiniArray<z.ZodMiniObject<{
            id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
            filename: z.ZodMiniString<string>;
            mimeType: z.ZodMiniString<string>;
            size: z.ZodMiniNumber<number>;
            inline: z.ZodMiniBoolean<boolean>;
        }, z.core.$strip>>;
    }, z.core.$strip>;
    visibility: z.ZodMiniOptional<z.ZodMiniEnum<{
        personal: "personal";
        public: "public";
    }>>;
}, z.core.$strip>;
export declare const draftSavedSchema: z.ZodMiniObject<{
    rev: z.ZodMiniNumber<number>;
    updatedAt: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const recipientsSchema: z.ZodMiniObject<{
    refused: z.ZodMiniArray<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const uploadResultSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniUUID, "UploadId", "out">;
    size: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const healthSchema: z.ZodMiniObject<{
    app: z.ZodMiniLiteral<"cloudflare-mail">;
    version: z.ZodMiniNumber<number>;
    web: z.ZodMiniDefault<z.ZodMiniNullable<z.ZodMiniString<string>>>;
}, z.core.$strip>;
export declare const statusSchema: z.ZodMiniObject<{
    app: z.ZodMiniLiteral<"cloudflare-mail">;
    version: z.ZodMiniNumber<number>;
    schema: z.ZodMiniNumber<number>;
    storage: z.ZodMiniObject<{
        r2Bytes: z.ZodMiniNumber<number>;
        dbBytes: z.ZodMiniNumber<number>;
    }, z.core.$strip>;
    inboxUnread: z.ZodMiniNumber<number>;
    unreadByAddress: z.ZodMiniDefault<z.ZodMiniRecord<z.ZodMiniString<string>, z.ZodMiniNumber<number>>>;
    changes: z.ZodMiniDefault<z.ZodMiniNumber<number>>;
    unreadByLabel: z.ZodMiniDefault<z.ZodMiniRecord<z.ZodMiniString<string>, z.ZodMiniNumber<number>>>;
    otherUnread: z.ZodMiniDefault<z.ZodMiniNumber<number>>;
    drafts: z.ZodMiniOptional<z.ZodMiniNumber<number>>;
    draftChanges: z.ZodMiniOptional<z.ZodMiniNumber<number>>;
}, z.core.$strip>;
export declare const storageOverviewSchema: z.ZodMiniObject<{
    conversations: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
        mailbox: z.ZodMiniEnum<{
            inbox: "inbox";
            archive: "archive";
            trash: "trash";
        }>;
        subject: z.ZodMiniString<string>;
        latestAt: z.ZodMiniNumber<number>;
        participants: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        bytes: z.ZodMiniNumber<number>;
    }, z.core.$strip>>;
    attachments: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "AttachmentId", "out">;
        threadId: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
        filename: z.ZodMiniString<string>;
        mimeType: z.ZodMiniString<string>;
        bytes: z.ZodMiniNumber<number>;
        subject: z.ZodMiniString<string>;
        date: z.ZodMiniNumber<number>;
    }, z.core.$strip>>;
    trash: z.ZodMiniObject<{
        threads: z.ZodMiniNumber<number>;
        bytes: z.ZodMiniNumber<number>;
    }, z.core.$strip>;
}, z.core.$strip>;
export declare const emptyTrashResultSchema: z.ZodMiniObject<{
    threads: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const eraseFilesResultSchema: z.ZodMiniObject<{
    deleted: z.ZodMiniNumber<number>;
    done: z.ZodMiniBoolean<boolean>;
}, z.core.$strip>;
export declare const platformSchema: z.ZodMiniEnum<{
    web: "web";
    ios: "ios";
    android: "android";
}>;
export declare const enrollRequestSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    platform: z.ZodMiniEnum<{
        web: "web";
        ios: "ios";
        android: "android";
    }>;
}, z.core.$strip>;
export declare const enrollResultSchema: z.ZodMiniObject<{
    deviceId: z.core.$ZodBranded<z.ZodMiniString<string>, "DeviceId", "out">;
    token: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const deviceSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "DeviceId", "out">;
    name: z.ZodMiniString<string>;
    platform: z.ZodMiniString<string>;
    createdAt: z.ZodMiniNumber<number>;
    lastSeenAt: z.ZodMiniNumber<number>;
    current: z.ZodMiniBoolean<boolean>;
    push: z.ZodMiniBoolean<boolean>;
    pushPreview: z.ZodMiniDefault<z.ZodMiniBoolean<boolean>>;
    pushExcerpt: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
    userId: z.ZodMiniOptional<z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">>;
}, z.core.$strip>;
export declare const devicePatchSchema: z.ZodMiniObject<{
    name: z.ZodMiniOptional<z.ZodMiniString<string>>;
    pushToken: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
    pushPreview: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
    pushExcerpt: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
}, z.core.$strip>;
export declare const contactSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    address: z.ZodMiniString<string>;
    sentCount: z.ZodMiniNumber<number>;
    lastAt: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const replacedRuleSchema: z.ZodMiniObject<{
    enabled: z.ZodMiniBoolean<boolean>;
    actions: z.ZodMiniArray<z.ZodMiniObject<{
        type: z.ZodMiniString<string>;
        value: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const settingsSchema: z.ZodMiniObject<{
    signatures: z.ZodMiniRecord<z.ZodMiniString<string>, z.ZodMiniString<string>>;
    names: z.ZodMiniDefault<z.ZodMiniRecord<z.ZodMiniString<string>, z.ZodMiniString<string>>>;
    forwardCopies: z.ZodMiniRecord<z.ZodMiniString<string>, z.ZodMiniString<string>>;
    replacedRules: z.ZodMiniDefault<z.ZodMiniRecord<z.ZodMiniString<string>, z.ZodMiniObject<{
        enabled: z.ZodMiniBoolean<boolean>;
        actions: z.ZodMiniArray<z.ZodMiniObject<{
            type: z.ZodMiniString<string>;
            value: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
        }, z.core.$strip>>;
    }, z.core.$strip>>>;
    addresses: z.ZodMiniDefault<z.ZodMiniArray<z.ZodMiniString<string>>>;
}, z.core.$strip>;
export declare const otherMailSchema: z.ZodMiniEnum<{
    keep: "keep";
    refuse: "refuse";
}>;
export declare const mailboxSettingsSchema: z.ZodMiniObject<{
    domains: z.ZodMiniArray<z.ZodMiniString<string>>;
    otherMail: z.ZodMiniEnum<{
        keep: "keep";
        refuse: "refuse";
    }>;
}, z.core.$strip>;
export declare const mailboxPatchSchema: z.ZodMiniObject<{
    domains: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
    otherMail: z.ZodMiniOptional<z.ZodMiniEnum<{
        keep: "keep";
        refuse: "refuse";
    }>>;
}, z.core.$strip>;
export declare const addressCreateSchema: z.ZodMiniObject<{
    address: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const addressPatchSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    signature: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const addressListSchema: z.ZodMiniObject<{
    addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const upgradeSchema: z.ZodMiniObject<{
    available: z.ZodMiniBoolean<boolean>;
}, z.core.$strip>;
export declare const copySchema: z.ZodMiniObject<{
    key: z.ZodMiniString<string>;
    to: z.ZodMiniString<string>;
    refused: z.ZodMiniBoolean<boolean>;
}, z.core.$strip>;
export declare const copyListSchema: z.ZodMiniObject<{
    copies: z.ZodMiniArray<z.ZodMiniObject<{
        key: z.ZodMiniString<string>;
        to: z.ZodMiniString<string>;
        refused: z.ZodMiniBoolean<boolean>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const copyRequestSchema: z.ZodMiniObject<{
    to: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const roleSchema: z.ZodMiniEnum<{
    owner: "owner";
    member: "member";
}>;
export declare const PASSWORD_ROUNDS = 600000;
export declare const PASSWORD_MIN_LENGTH = 8;
export declare const usernameSchema: z.ZodMiniString<string>;
export declare const passwordKeySchema: z.ZodMiniString<string>;
export declare const passwordSaltSchema: z.ZodMiniString<string>;
export declare const newPasswordSchema: z.ZodMiniObject<{
    salt: z.ZodMiniString<string>;
    rounds: z.ZodMiniInt;
    key: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const passwordParamsRequestSchema: z.ZodMiniObject<{
    username: z.ZodMiniString<string>;
}, z.core.$strip>;
export declare const passwordParamsSchema: z.ZodMiniObject<{
    salt: z.ZodMiniString<string>;
    rounds: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const passwordChangeSchema: z.ZodMiniObject<{
    current: z.ZodMiniOptional<z.ZodMiniString<string>>;
    password: z.ZodMiniObject<{
        salt: z.ZodMiniString<string>;
        rounds: z.ZodMiniInt;
        key: z.ZodMiniString<string>;
    }, z.core.$strip>;
}, z.core.$strip>;
export declare const passwordResetSchema: z.ZodMiniObject<{
    password: z.ZodMiniNullable<z.ZodMiniObject<{
        salt: z.ZodMiniString<string>;
        rounds: z.ZodMiniInt;
        key: z.ZodMiniString<string>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const userSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">;
    name: z.ZodMiniString<string>;
    role: z.ZodMiniEnum<{
        owner: "owner";
        member: "member";
    }>;
    addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
    devices: z.ZodMiniNumber<number>;
    createdAt: z.ZodMiniNumber<number>;
    username: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
    hasPassword: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
}, z.core.$strip>;
export declare const userCreateSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    role: z.ZodMiniEnum<{
        owner: "owner";
        member: "member";
    }>;
    addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
    username: z.ZodMiniString<string>;
    password: z.ZodMiniOptional<z.ZodMiniObject<{
        salt: z.ZodMiniString<string>;
        rounds: z.ZodMiniInt;
        key: z.ZodMiniString<string>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const userPatchSchema: z.ZodMiniObject<{
    name: z.ZodMiniOptional<z.ZodMiniString<string>>;
    role: z.ZodMiniOptional<z.ZodMiniEnum<{
        owner: "owner";
        member: "member";
    }>>;
    addresses: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
    username: z.ZodMiniOptional<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const meSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">;
    name: z.ZodMiniString<string>;
    role: z.ZodMiniEnum<{
        owner: "owner";
        member: "member";
    }>;
    addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
    deviceId: z.core.$ZodBranded<z.ZodMiniString<string>, "DeviceId", "out">;
    username: z.ZodMiniOptional<z.ZodMiniNullable<z.ZodMiniString<string>>>;
    hasPassword: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
}, z.core.$strip>;
export declare const mePatchSchema: z.ZodMiniObject<{
    name: z.ZodMiniOptional<z.ZodMiniString<string>>;
    username: z.ZodMiniOptional<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const codeRequestSchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"link">;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"invite">;
    userId: z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">;
}, z.core.$strip>], "kind">;
export declare const codeResultSchema: z.ZodMiniObject<{
    code: z.ZodMiniString<string>;
    expiresAt: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const sessionModeSchema: z.ZodMiniEnum<{
    token: "token";
    cookie: "cookie";
}>;
export declare const sessionRequestSchema: z.ZodMiniObject<{
    code: z.ZodMiniString<string>;
    name: z.ZodMiniString<string>;
    platform: z.ZodMiniEnum<{
        web: "web";
        ios: "ios";
        android: "android";
    }>;
    mode: z.ZodMiniEnum<{
        token: "token";
        cookie: "cookie";
    }>;
}, z.core.$strip>;
export declare const loginRequestSchema: z.ZodMiniObject<{
    username: z.ZodMiniString<string>;
    key: z.ZodMiniString<string>;
    name: z.ZodMiniString<string>;
    platform: z.ZodMiniEnum<{
        web: "web";
        ios: "ios";
        android: "android";
    }>;
    mode: z.ZodMiniEnum<{
        token: "token";
        cookie: "cookie";
    }>;
}, z.core.$strip>;
export declare const sessionResultSchema: z.ZodMiniObject<{
    deviceId: z.core.$ZodBranded<z.ZodMiniString<string>, "DeviceId", "out">;
    userId: z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">;
    token: z.ZodMiniOptional<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const pairingRequestSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    platform: z.ZodMiniEnum<{
        web: "web";
        ios: "ios";
        android: "android";
    }>;
}, z.core.$strip>;
export declare const pairingStartSchema: z.ZodMiniObject<{
    code: z.ZodMiniString<string>;
    secret: z.ZodMiniString<string>;
    expiresAt: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const pairingInfoSchema: z.ZodMiniObject<{
    name: z.ZodMiniString<string>;
    platform: z.ZodMiniString<string>;
    createdAt: z.ZodMiniNumber<number>;
    expiresAt: z.ZodMiniNumber<number>;
}, z.core.$strip>;
export declare const pairingClaimSchema: z.ZodMiniObject<{
    secret: z.ZodMiniString<string>;
    mode: z.ZodMiniEnum<{
        token: "token";
        cookie: "cookie";
    }>;
}, z.core.$strip>;
export declare const pairingClaimResultSchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"waiting">;
    expiresAt: z.ZodMiniNumber<number>;
}, z.core.$strip>, z.ZodMiniObject<{
    kind: z.ZodMiniLiteral<"approved">;
    session: z.ZodMiniObject<{
        deviceId: z.core.$ZodBranded<z.ZodMiniString<string>, "DeviceId", "out">;
        userId: z.core.$ZodBranded<z.ZodMiniString<string>, "UserId", "out">;
        token: z.ZodMiniOptional<z.ZodMiniString<string>>;
    }, z.core.$strip>;
}, z.core.$strip>], "kind">;
export declare const MAX_WEBHOOKS = 10;
export declare const webhookIdSchema: z.core.$ZodBranded<z.ZodMiniString<string>, "WebhookId", "out">;
export declare const webhookEventTypeSchema: z.ZodMiniEnum<{
    "message.received": "message.received";
    "webhook.test": "webhook.test";
}>;
export declare const webhookDeliverySchema: z.ZodMiniObject<{
    id: z.ZodMiniString<string>;
    type: z.ZodMiniEnum<{
        "message.received": "message.received";
        "webhook.test": "webhook.test";
    }>;
    createdAt: z.ZodMiniNumber<number>;
    state: z.ZodMiniEnum<{
        pending: "pending";
        failed: "failed";
        delivered: "delivered";
    }>;
    attempts: z.ZodMiniNumber<number>;
    nextAttemptAt: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
    lastAttemptAt: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
    lastStatus: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
    lastAnswer: z.ZodMiniNullable<z.ZodMiniString<string>>;
}, z.core.$strip>;
export declare const webhookSchema: z.ZodMiniObject<{
    id: z.core.$ZodBranded<z.ZodMiniString<string>, "WebhookId", "out">;
    url: z.ZodMiniString<string>;
    secret: z.ZodMiniString<string>;
    addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
    includeText: z.ZodMiniBoolean<boolean>;
    enabled: z.ZodMiniBoolean<boolean>;
    disabledReason: z.ZodMiniNullable<z.ZodMiniString<string>>;
    createdAt: z.ZodMiniNumber<number>;
    deliveries: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.ZodMiniString<string>;
        type: z.ZodMiniEnum<{
            "message.received": "message.received";
            "webhook.test": "webhook.test";
        }>;
        createdAt: z.ZodMiniNumber<number>;
        state: z.ZodMiniEnum<{
            pending: "pending";
            failed: "failed";
            delivered: "delivered";
        }>;
        attempts: z.ZodMiniNumber<number>;
        nextAttemptAt: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
        lastAttemptAt: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
        lastStatus: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
        lastAnswer: z.ZodMiniNullable<z.ZodMiniString<string>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const webhookListSchema: z.ZodMiniObject<{
    webhooks: z.ZodMiniArray<z.ZodMiniObject<{
        id: z.core.$ZodBranded<z.ZodMiniString<string>, "WebhookId", "out">;
        url: z.ZodMiniString<string>;
        secret: z.ZodMiniString<string>;
        addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
        includeText: z.ZodMiniBoolean<boolean>;
        enabled: z.ZodMiniBoolean<boolean>;
        disabledReason: z.ZodMiniNullable<z.ZodMiniString<string>>;
        createdAt: z.ZodMiniNumber<number>;
        deliveries: z.ZodMiniArray<z.ZodMiniObject<{
            id: z.ZodMiniString<string>;
            type: z.ZodMiniEnum<{
                "message.received": "message.received";
                "webhook.test": "webhook.test";
            }>;
            createdAt: z.ZodMiniNumber<number>;
            state: z.ZodMiniEnum<{
                pending: "pending";
                failed: "failed";
                delivered: "delivered";
            }>;
            attempts: z.ZodMiniNumber<number>;
            nextAttemptAt: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
            lastAttemptAt: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
            lastStatus: z.ZodMiniNullable<z.ZodMiniNumber<number>>;
            lastAnswer: z.ZodMiniNullable<z.ZodMiniString<string>>;
        }, z.core.$strip>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const webhookInputSchema: z.ZodMiniObject<{
    url: z.ZodMiniString<string>;
    addresses: z.ZodMiniArray<z.ZodMiniString<string>>;
    includeText: z.ZodMiniBoolean<boolean>;
}, z.core.$strip>;
export declare const webhookPatchSchema: z.ZodMiniObject<{
    url: z.ZodMiniOptional<z.ZodMiniString<string>>;
    addresses: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
    includeText: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
    enabled: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
}, z.core.$strip>;
export declare const webhookMessageSchema: z.ZodMiniObject<{
    messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
    threadId: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
    ownAddress: z.ZodMiniString<string>;
    from: z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>;
    to: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    cc: z.ZodMiniArray<z.ZodMiniObject<{
        name: z.ZodMiniString<string>;
        address: z.ZodMiniString<string>;
    }, z.core.$strip>>;
    subject: z.ZodMiniString<string>;
    snippet: z.ZodMiniString<string>;
    date: z.ZodMiniNumber<number>;
    attachments: z.ZodMiniArray<z.ZodMiniObject<{
        filename: z.ZodMiniString<string>;
        mimeType: z.ZodMiniString<string>;
        size: z.ZodMiniNumber<number>;
        inline: z.ZodMiniBoolean<boolean>;
    }, z.core.$strip>>;
    text: z.ZodMiniOptional<z.ZodMiniString<string>>;
    textTruncated: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
}, z.core.$strip>;
export declare const webhookEventSchema: z.ZodMiniDiscriminatedUnion<[z.ZodMiniObject<{
    type: z.ZodMiniLiteral<"message.received">;
    timestamp: z.ZodMiniString<string>;
    data: z.ZodMiniObject<{
        messageId: z.core.$ZodBranded<z.ZodMiniString<string>, "MessageId", "out">;
        threadId: z.core.$ZodBranded<z.ZodMiniString<string>, "ThreadId", "out">;
        ownAddress: z.ZodMiniString<string>;
        from: z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>;
        to: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        cc: z.ZodMiniArray<z.ZodMiniObject<{
            name: z.ZodMiniString<string>;
            address: z.ZodMiniString<string>;
        }, z.core.$strip>>;
        subject: z.ZodMiniString<string>;
        snippet: z.ZodMiniString<string>;
        date: z.ZodMiniNumber<number>;
        attachments: z.ZodMiniArray<z.ZodMiniObject<{
            filename: z.ZodMiniString<string>;
            mimeType: z.ZodMiniString<string>;
            size: z.ZodMiniNumber<number>;
            inline: z.ZodMiniBoolean<boolean>;
        }, z.core.$strip>>;
        text: z.ZodMiniOptional<z.ZodMiniString<string>>;
        textTruncated: z.ZodMiniOptional<z.ZodMiniBoolean<boolean>>;
    }, z.core.$strip>;
}, z.core.$strip>, z.ZodMiniObject<{
    type: z.ZodMiniLiteral<"webhook.test">;
    timestamp: z.ZodMiniString<string>;
    data: z.ZodMiniObject<{
        webhookId: z.core.$ZodBranded<z.ZodMiniString<string>, "WebhookId", "out">;
    }, z.core.$strip>;
}, z.core.$strip>], "type">;
export declare const apiErrorCodeSchema: z.ZodMiniEnum<{
    unauthorized: "unauthorized";
    device_revoked: "device_revoked";
    enrollment_invalid: "enrollment_invalid";
    not_found: "not_found";
    invalid_request: "invalid_request";
    payload_too_large: "payload_too_large";
    send_in_progress: "send_in_progress";
    upload_missing: "upload_missing";
    recipient_not_verified: "recipient_not_verified";
    recipient_suppressed: "recipient_suppressed";
    too_many_recipients: "too_many_recipients";
    too_many_attachments: "too_many_attachments";
    message_too_large: "message_too_large";
    sender_not_ready: "sender_not_ready";
    sending_paused: "sending_paused";
    daily_limit: "daily_limit";
    rate_limited: "rate_limited";
    send_failed: "send_failed";
    internal: "internal";
    forbidden: "forbidden";
    code_invalid: "code_invalid";
    too_many_pairings: "too_many_pairings";
    label_exists: "label_exists";
    too_many_labels: "too_many_labels";
    draft_changed: "draft_changed";
    too_many_drafts: "too_many_drafts";
    too_many_webhooks: "too_many_webhooks";
    address_unknown: "address_unknown";
    domain_unknown: "domain_unknown";
    login_invalid: "login_invalid";
    login_wait: "login_wait";
    username_taken: "username_taken";
    password_invalid: "password_invalid";
}>;
export declare const apiErrorSchema: z.ZodMiniObject<{
    error: z.ZodMiniObject<{
        code: z.ZodMiniEnum<{
            unauthorized: "unauthorized";
            device_revoked: "device_revoked";
            enrollment_invalid: "enrollment_invalid";
            not_found: "not_found";
            invalid_request: "invalid_request";
            payload_too_large: "payload_too_large";
            send_in_progress: "send_in_progress";
            upload_missing: "upload_missing";
            recipient_not_verified: "recipient_not_verified";
            recipient_suppressed: "recipient_suppressed";
            too_many_recipients: "too_many_recipients";
            too_many_attachments: "too_many_attachments";
            message_too_large: "message_too_large";
            sender_not_ready: "sender_not_ready";
            sending_paused: "sending_paused";
            daily_limit: "daily_limit";
            rate_limited: "rate_limited";
            send_failed: "send_failed";
            internal: "internal";
            forbidden: "forbidden";
            code_invalid: "code_invalid";
            too_many_pairings: "too_many_pairings";
            label_exists: "label_exists";
            too_many_labels: "too_many_labels";
            draft_changed: "draft_changed";
            too_many_drafts: "too_many_drafts";
            too_many_webhooks: "too_many_webhooks";
            address_unknown: "address_unknown";
            domain_unknown: "domain_unknown";
            login_invalid: "login_invalid";
            login_wait: "login_wait";
            username_taken: "username_taken";
            password_invalid: "password_invalid";
        }>;
        message: z.ZodMiniString<string>;
        cloudflareCode: z.ZodMiniOptional<z.ZodMiniString<string>>;
        recipients: z.ZodMiniOptional<z.ZodMiniArray<z.ZodMiniString<string>>>;
    }, z.core.$strip>;
}, z.core.$strip>;
export type ThreadId = z.infer<typeof threadIdSchema>;
export type MessageId = z.infer<typeof messageIdSchema>;
export type AttachmentId = z.infer<typeof attachmentIdSchema>;
export type UploadId = z.infer<typeof uploadIdSchema>;
export type DeviceId = z.infer<typeof deviceIdSchema>;
export type Mailbox = z.infer<typeof mailboxSchema>;
export type View = z.infer<typeof viewSchema>;
export type Person = z.infer<typeof personSchema>;
export type Participant = z.infer<typeof participantSchema>;
export type ThreadSummary = z.infer<typeof threadSummarySchema>;
export type ThreadPage = z.infer<typeof threadPageSchema>;
export type AuthResults = z.infer<typeof authResultsSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type BodyState = z.infer<typeof bodyStateSchema>;
export type Message = z.infer<typeof messageSchema>;
export type ThreadDetail = z.infer<typeof threadDetailSchema>;
export type Body = z.infer<typeof bodySchema>;
export type ThreadAction = z.infer<typeof threadActionSchema>;
export type LabelAction = z.infer<typeof labelActionSchema>;
export type ThreadActionRequest = z.infer<typeof threadActionRequestSchema>;
export type LabelId = z.infer<typeof labelIdSchema>;
export type LabelColor = z.infer<typeof labelColorSchema>;
export type Label = z.infer<typeof labelSchema>;
export type LabelInput = z.infer<typeof labelInputSchema>;
export type LabelPatch = z.infer<typeof labelPatchSchema>;
export type DraftId = z.infer<typeof draftIdSchema>;
export type DraftFile = z.infer<typeof draftFileSchema>;
export type DraftContent = z.infer<typeof draftContentSchema>;
export type Draft = z.infer<typeof draftSchema>;
export type DraftSummary = z.infer<typeof draftSummarySchema>;
export type DraftVisibility = z.infer<typeof draftVisibilitySchema>;
export type DraftAuthor = z.infer<typeof draftAuthorSchema>;
export type DraftSave = z.infer<typeof draftSaveSchema>;
export type SendContext = z.infer<typeof sendContextSchema>;
export type SendRequest = z.infer<typeof sendRequestSchema>;
export type SendResult = z.infer<typeof sendResultSchema>;
export type UploadResult = z.infer<typeof uploadResultSchema>;
export type Health = z.infer<typeof healthSchema>;
export type Status = z.infer<typeof statusSchema>;
export type StorageOverview = z.infer<typeof storageOverviewSchema>;
export type Platform = z.infer<typeof platformSchema>;
export type EnrollRequest = z.infer<typeof enrollRequestSchema>;
export type EnrollResult = z.infer<typeof enrollResultSchema>;
export type Device = z.infer<typeof deviceSchema>;
export type DevicePatch = z.infer<typeof devicePatchSchema>;
export type Contact = z.infer<typeof contactSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type ReplacedRule = z.infer<typeof replacedRuleSchema>;
export type UserId = z.infer<typeof userIdSchema>;
export type Role = z.infer<typeof roleSchema>;
export type User = z.infer<typeof userSchema>;
export type UserCreate = z.infer<typeof userCreateSchema>;
export type UserPatch = z.infer<typeof userPatchSchema>;
export type NewPassword = z.infer<typeof newPasswordSchema>;
export type PasswordChange = z.infer<typeof passwordChangeSchema>;
export type OtherMail = z.infer<typeof otherMailSchema>;
export type MailboxSettings = z.infer<typeof mailboxSettingsSchema>;
export type MailboxPatch = z.infer<typeof mailboxPatchSchema>;
export type AddressCreate = z.infer<typeof addressCreateSchema>;
export type AddressPatch = z.infer<typeof addressPatchSchema>;
export type AddressList = z.infer<typeof addressListSchema>;
export type Me = z.infer<typeof meSchema>;
export type CodeRequest = z.infer<typeof codeRequestSchema>;
export type Copy = z.infer<typeof copySchema>;
export type CopyRequest = z.infer<typeof copyRequestSchema>;
export type CodeResult = z.infer<typeof codeResultSchema>;
export type SessionMode = z.infer<typeof sessionModeSchema>;
export type SessionRequest = z.infer<typeof sessionRequestSchema>;
export type SessionResult = z.infer<typeof sessionResultSchema>;
export type PairingRequest = z.infer<typeof pairingRequestSchema>;
export type PairingStart = z.infer<typeof pairingStartSchema>;
export type PairingInfo = z.infer<typeof pairingInfoSchema>;
export type PairingClaim = z.infer<typeof pairingClaimSchema>;
export type PairingClaimResult = z.infer<typeof pairingClaimResultSchema>;
export type WebhookId = z.infer<typeof webhookIdSchema>;
export type WebhookEventType = z.infer<typeof webhookEventTypeSchema>;
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;
export type Webhook = z.infer<typeof webhookSchema>;
export type WebhookInput = z.infer<typeof webhookInputSchema>;
export type WebhookPatch = z.infer<typeof webhookPatchSchema>;
export type WebhookMessage = z.infer<typeof webhookMessageSchema>;
export type WebhookEvent = z.infer<typeof webhookEventSchema>;
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
