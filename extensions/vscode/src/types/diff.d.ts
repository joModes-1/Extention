declare module 'diff' {
  export interface Change {
    added?: boolean;
    removed?: boolean;
    value: string;
    count?: number;
  }

  export function diffLines(oldStr: string, newStr: string): Change[];
  export function diffWords(oldStr: string, newStr: string): Change[];
  export function diffChars(oldStr: string, newStr: string): Change[];

  export interface ArrayChange<T> {
    added?: boolean;
    removed?: boolean;
    value: T[];
    count?: number;
  }
  export function diffArrays<T>(oldArr: T[], newArr: T[]): ArrayChange<T>[];
}
