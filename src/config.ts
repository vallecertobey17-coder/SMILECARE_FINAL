// Official System Identity & Regulatory Constants — Municipal Health Office of Taytay, Rizal
export const MUNICIPALITY = 'Taytay'
export const PROVINCE = 'Rizal'
export const PROGRAM_SLOGAN = 'Serbisyong May Ngiti!'
export const SERVED_POPULATION = '397,111'

export const PROJECT = {
  name: 'SMILECare',
  title:
    'SMILECare: An Integrated Mobile Health Information System with Inventory and Analytics for the Rolling Botika Services of Taytay, Rizal',
  operator: 'Municipal Health Office (MHO) of Taytay, Rizal',
  tagline:
    "Operated by the Municipal Health Office of Taytay, Rizal under 'Serbisyong May Ngiti!' — bringing primary care, vaccinations, and FEFO-verified essential medicines closer to ~397,111 Taytayeños.",
  team: [
    { name: 'Alanzalon, AJ F.', role: 'Project Leader' },
    { name: 'Capili, Renji Gian M.', role: 'System Analyst & Developer' },
    { name: 'Compa, Alfredo Jr. P.', role: 'Backend & Inventory Architect' },
    { name: 'Peñalosa, Jorge D.', role: 'UI/UX & PWA Engineer' },
    { name: 'Vallecer, Tobey DS.', role: 'QA & Analytics Lead' },
  ],
  supportEmail: 'mho-it@taytayrizal.gov.ph',
  supportPhone: '(02) 8286-6146',
  supportAddress: 'Municipal Health Office Compound, Town Center, Brgy. Dolores, Taytay, Rizal 1920, Philippines',
  supportHours: 'Mon–Sat, 8:00 AM – 5:00 PM',
}

export const NON_DIAGNOSTIC_DISCLAIMER =
  'Clinical & Regulatory Notice: SMILECare and the Smile Health Assistant provide public health scheduling, FEFO inventory transparency, and general non-diagnostic health guidance only. They do not diagnose medical conditions, issue prescriptions, or replace consultations with a licensed Municipal Health Office physician.'

/** Primary community health programs under Taytay Rolling Botika. */
export const PROGRAM_INFO = [
  { name: 'Free Primary Consultations', text: 'General primary-care check-ups with Municipal Health Office physicians during Rolling Botika barangay visits.' },
  { name: 'Rapid Blood Sugar Screening', text: 'Capillary fasting and random blood glucose checks for early diabetes detection and follow-up.' },
  { name: 'FEFO Medicine Distribution', text: 'Free maintenance and essential primary-care medicines dispensed under WHO/FDA First-Expiry, First-Out safeguards.' },
  { name: 'Vision & Vital Signs Screening', text: 'Blood pressure, pulse oximetry, temperature, and primary vision assessments in your barangay.' },
  { name: 'Community Vaccinations', text: 'Influenza, pneumococcal, maternal Td, and routine immunizations recorded in your digital health history.' },
]

export const SUPPORT = {
  email: PROJECT.supportEmail,
  phone: PROJECT.supportPhone,
  hours: PROJECT.supportHours,
}
