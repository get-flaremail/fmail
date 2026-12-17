export declare const MAIN_MODULE = "index.js";
export interface WorkerUpload {
    compatibilityDate: string;
    bucket: string;
    firstInstall: {
        signingKey: string;
    } | null;
    pushUrl: string | undefined;
    web: {
        files: string;
        release: string;
        headers: string;
    } | null;
    setupUrl?: string;
}
export declare function workerUploadMetadata(upload: WorkerUpload): {
    bindings: ({
        type: string;
        name: string;
        class_name: string;
        bucket_name?: undefined;
        text?: undefined;
    } | {
        type: string;
        name: string;
        bucket_name: string;
        class_name?: undefined;
        text?: undefined;
    } | {
        type: string;
        name: string;
        class_name?: undefined;
        bucket_name?: undefined;
        text?: undefined;
    } | {
        type: string;
        name: string;
        text: string;
        class_name?: undefined;
        bucket_name?: undefined;
    })[];
    migrations: {
        new_tag: string;
        new_sqlite_classes: string[];
    };
    keep_bindings?: undefined;
    main_module: string;
    compatibility_date: string;
} | {
    bindings: ({
        type: string;
        name: string;
        class_name: string;
        bucket_name?: undefined;
        text?: undefined;
    } | {
        type: string;
        name: string;
        bucket_name: string;
        class_name?: undefined;
        text?: undefined;
    } | {
        type: string;
        name: string;
        class_name?: undefined;
        bucket_name?: undefined;
        text?: undefined;
    } | {
        type: string;
        name: string;
        text: string;
        class_name?: undefined;
        bucket_name?: undefined;
    })[];
    keep_bindings: string[];
    migrations?: undefined;
    main_module: string;
    compatibility_date: string;
};
