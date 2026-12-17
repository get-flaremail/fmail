export declare const PLACES: readonly ["inbox", "archive", "sent", "trash", "anywhere"];
export type Place = (typeof PLACES)[number];
export declare const STATES: readonly ["starred", "unread", "read"];
export type State = (typeof STATES)[number];
export interface Day {
    year: number;
    month: number;
    day: number;
}
export interface Size {
    amount: number;
    unit: '' | 'K' | 'M';
}
export type Condition = {
    kind: 'word';
    text: string;
} | {
    kind: 'without';
    text: string;
} | {
    kind: 'from';
    text: string;
} | {
    kind: 'to';
    text: string;
} | {
    kind: 'subject';
    text: string;
} | {
    kind: 'larger';
    size: Size;
} | {
    kind: 'smaller';
    size: Size;
} | {
    kind: 'after';
    day: Day;
} | {
    kind: 'before';
    day: Day;
} | {
    kind: 'in';
    place: Place;
} | {
    kind: 'is';
    state: State;
} | {
    kind: 'label';
    name: string;
} | {
    kind: 'attachment';
};
export declare const MAX_CONDITIONS = 16;
export declare const bytesOf: (size: Size) => number;
export interface ParsedSearch {
    conditions: Condition[];
    leftOut: number;
}
export declare function readSearch(input: string): ParsedSearch;
export declare function parseSearch(input: string): Condition[];
export declare function startOfDay(day: Day, zone: string): number;
export declare function isTimeZone(zone: string): boolean;
export declare function searchText(conditions: readonly Condition[]): string;
export declare const SPANS: readonly [{
    readonly label: "1 day";
    readonly unit: "day";
    readonly count: 1;
}, {
    readonly label: "3 days";
    readonly unit: "day";
    readonly count: 3;
}, {
    readonly label: "1 week";
    readonly unit: "day";
    readonly count: 7;
}, {
    readonly label: "2 weeks";
    readonly unit: "day";
    readonly count: 14;
}, {
    readonly label: "1 month";
    readonly unit: "month";
    readonly count: 1;
}, {
    readonly label: "2 months";
    readonly unit: "month";
    readonly count: 2;
}, {
    readonly label: "6 months";
    readonly unit: "month";
    readonly count: 6;
}, {
    readonly label: "1 year";
    readonly unit: "month";
    readonly count: 12;
}];
type Span = (typeof SPANS)[number];
export declare const PLACE_CHOICES: readonly [{
    readonly label: "All mail";
    readonly value: "";
}, {
    readonly label: "Inbox";
    readonly value: "in:inbox";
}, {
    readonly label: "Starred";
    readonly value: "is:starred";
}, {
    readonly label: "Sent";
    readonly value: "in:sent";
}, {
    readonly label: "Archive";
    readonly value: "in:archive";
}, {
    readonly label: "Trash";
    readonly value: "in:trash";
}, {
    readonly label: "Unread";
    readonly value: "is:unread";
}];
export declare const labelChoice: (name: string) => {
    label: string;
    value: string;
};
export interface SearchFields {
    from: string;
    to: string;
    subject: string;
    words: string;
    without: string;
    size: {
        compare: 'larger' | 'smaller';
        amount: string;
        unit: 'MB' | 'KB';
    };
    within: Span['label'];
    date: string;
    place: string;
    attachment: boolean;
}
export declare function fieldsOf(text: string, labels: readonly string[]): SearchFields;
export declare function fieldsText(fields: SearchFields): string;
export {};
