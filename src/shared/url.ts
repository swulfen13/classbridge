/** Address inside the app. The site may live in a subfolder (GitHub Pages: /classbridge/). */
export const appUrl = (path = ""): string => import.meta.env.BASE_URL + path;
