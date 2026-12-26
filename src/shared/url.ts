/** Address inside the app. The site may live in a subfolder (GitHub Pages: /classbridge/). */
export const appUrl = (path = ""): string => import.meta.env.BASE_URL + path;

/** The code is a parameter, not a folder: a static host knows the page /join/, but answers /join/1234 with "404". */
export const joinUrl = (code?: string): string => appUrl(code ? `join/?code=${code}` : "join/");
