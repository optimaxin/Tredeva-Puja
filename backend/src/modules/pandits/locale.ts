import { Inject, Injectable } from '@nestjs/common';
import type { Locale } from '../../db/schema/enums.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';

/** `Accept-Language` wins when it names en or hi; otherwise the user's stored locale. */
export function resolveLocale(acceptLanguage: string | undefined, userLocale: Locale): Locale {
  const first = acceptLanguage?.split(',')[0]?.trim().toLowerCase() ?? '';
  if (first.startsWith('hi')) return 'hi';
  if (first.startsWith('en')) return 'en';
  return userLocale;
}

export const pick = (locale: Locale, en: string, hi: string | null | undefined): string =>
  locale === 'hi' && hi ? hi : en;

@Injectable()
export class LocaleService {
  constructor(@Inject(USERS_REPOSITORY) private readonly users: UsersRepository) {}

  async forUser(userId: string, acceptLanguage: string | undefined): Promise<Locale> {
    const user = await this.users.findById(userId);
    return resolveLocale(acceptLanguage, user?.locale ?? 'en');
  }
}
