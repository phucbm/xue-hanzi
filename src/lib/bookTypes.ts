/**
 * What the private book answers (src/lib/book.ts). Types only, safe for the browser. The book is a private database
 * behind a service binding: none of its text belongs in this repo.
 */
export interface BookExample {
  zh: string;
  vi?: string;
}

export interface BookSense {
  n?: number;
  pos?: string;
  register?: string;
  def: string;
  /** Our Vietnamese of the definition; absent for words not translated yet. */
  vi?: string;
  /** Several meanings of one sense, each with its own examples. */
  vi_parts?: { vi: string; examples?: BookExample[] }[];
  examples?: string[];
  examples_vi?: (string | null)[];
  note?: string;
}

export interface BookHead {
  word: string;
  homograph?: number;
  pinyin: string | null;
  page: number;
  doubts?: string[];
}

export interface BookEntry extends BookHead {
  id: string;
  note?: string;
  see_also?: string[];
  examples_left_out?: string;
  senses: BookSense[];
}

export interface BookWord {
  /** The book's name, as shown on screen. */
  source: string;
  /** Set when the answer holds our Vietnamese. */
  vi_source?: string;
  results: { entries: BookEntry[] }[];
}

export interface BookMeaning {
  source: string;
  results: (BookHead & { senses: BookSense[] })[];
}

export interface Book {
  word(word: string): Promise<BookWord>;
  meaning(text: string): Promise<BookMeaning>;
  scan(id: string): Promise<{ picture: string }>;
}
