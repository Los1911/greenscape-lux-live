/**
 * Edge Function Name Constants
 * Centralized configuration for all Supabase Edge Function calls
 */

// Note: Password reset now uses Supabase's built-in resetPasswordForEmail method
// instead of a custom edge function

// Other edge function names can be added here as needed
export const EDGE_FN_LANDSCAPER_SIGNUP = "landscaper-signup-email";
export const EDGE_FN_PARTNER_SIGNUP = "partner-signup-email";
export const EDGE_FN_ONBOARDING_CHECKLIST = "onboarding-checklist-email";