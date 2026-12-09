/** A country name pack: demo vocabulary only (fictitious people), plus country formats for generated records. */
export type NamePack = {
  /** ISO 3166-1 alpha-2, lower case. */
  country: string;
  currency: string;
  /** Indicative units of the group currency (INR) per one unit of this currency, used only when no stored rate exists. */
  indicativeInrPerUnit: number;
  phone: { prefix: string; digits: number };
  /** National ID shape for generated summary sheets: letters `A`, digits `9`. */
  idFormat: string;
  female: readonly string[];
  male: readonly string[];
  /** Surnames; India packs group them by region so a person's names stay regionally coherent. */
  surnames: Readonly<Record<string, readonly string[]>>;
  /** Public holidays as month-day and name. */
  holidays: ReadonlyArray<readonly [string, string]>;
};
