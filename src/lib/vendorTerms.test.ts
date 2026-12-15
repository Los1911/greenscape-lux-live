import {describe,it,expect} from 'vitest';
import {VENDOR_AGREEMENT_VERSION,VENDOR_TERMS_SUMMARY,hasCurrentVendorTerms} from './vendorTerms';
describe('vendor terms',()=>{it('summary covers owner gates',()=>{const s=VENDOR_TERMS_SUMMARY.join(' ');expect(s).toMatch(/Independent contractor/);expect(s).toMatch(/no job volume/);expect(s).toMatch(/proof photos/);expect(s).toMatch(/No side deals/)});it('current version only',()=>{expect(hasCurrentVendorTerms([{agreement_version:VENDOR_AGREEMENT_VERSION}])).toBe(true);expect(hasCurrentVendorTerms([{agreement_version:'old'}])).toBe(false)})});
