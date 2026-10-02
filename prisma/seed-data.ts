/** Document categories (TOR 2.1). Shared by the seed script and e2e helpers. */
export const SEED_CATEGORIES = [
  {
    code: 'REGULATION',
    name: 'ຂໍ້ກຳນົດ',
    description: 'Regulations',
  },
  {
    code: 'DECISION',
    name: 'ຂໍ້ຕົກລົງ',
    description: 'Decisions / Resolutions',
  },
  {
    code: 'GUIDELINE',
    name: 'ຂໍ້ແນະນຳ',
    description: 'Guidelines / Directives',
  },
  {
    code: 'NOTICE',
    name: 'ແຈ້ງການ',
    description: 'Notices / Announcements',
  },
  {
    code: 'INTERNAL_RULE',
    name: 'ລະບຽບການພາຍໃນ',
    description: 'Internal Rules',
  },
  {
    code: 'OTHER',
    name: 'ນິຕິກຳອື່ນໆ',
    description: 'Other Legal Documents',
  },
] as const;
