import type { NextFunction, Request, Response } from 'express';

/**
 * The fonts that were replaced, by the address they had. Released portals and browser extensions still ask for the old
 * address, and images already edited still name the old family.
 */
export const REPLACED_FONTS: Readonly<Record<string, string>> = {
  '/fonts/Avenir/Avenir.otf': '/fonts/Nunito_Sans/NunitoSans-Regular.ttf',
  '/fonts/Marker_Felt/Marker%20Felt.ttf':
    '/fonts/Boogaloo/Boogaloo-Regular.ttf',
  '/fonts/Octavia/Octavia.otf': '/fonts/Rouge_Script/RougeScript-Regular.ttf',
};

/** Answers the old address of a replaced font with the font that took its place. Goes before the static files. */
export function serveReplacedFonts(
  request: Request,
  _response: Response,
  next: NextFunction,
) {
  const replacement = REPLACED_FONTS[request.path];
  if (replacement) {
    request.url = replacement;
  }
  next();
}
