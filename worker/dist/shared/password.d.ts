export declare function passwordKey({ password, salt, rounds, }: {
    password: string;
    salt: string;
    rounds: number;
}): Promise<string>;
export declare function newPassword(password: string): Promise<{
    salt: string;
    rounds: number;
    key: string;
}>;
