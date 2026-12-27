import React from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import Logo from './Logo';
import { trackAnalyticsEvent } from '@/lib/analytics';

const linkCls = 'inline-flex min-h-[44px] items-center rounded-md text-slate-300 hover:text-emerald-400 transition-colors text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black';

const Footer: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  
  // Hide "Request a Quote" button on landscaper dashboard pages
  const isLandscaperDashboard = location.pathname.startsWith('/landscaper-dashboard');

  
  return (
    <footer className="relative z-10 bg-black py-12 px-6 border-t border-emerald-500/10">
      <div className="max-w-7xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 mb-8">

          <div className="space-y-4">
            <div className="flex items-center gap-3"><Logo size="small" className="h-12 w-12" /><span className="text-lg font-bold text-white">GreenScape Lux</span></div>
            <p className="text-slate-300 text-sm leading-relaxed max-w-xs">
              Clear price first, prepay before scheduling, and before and after proof photos for completed jobs. Coverage is confirmed by ZIP code before a quote is approved.
            </p>
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="text-white font-semibold text-sm mb-4">Quick Links</h3>
            <ul>
              <li><Link to="/" className={linkCls}>Home</Link></li>
              <li><Link to="/about" className={linkCls}>About Us</Link></li>
              <li><Link to="/partners" onClick={() => trackAnalyticsEvent('partner_cta_click', { source: 'footer' })} className={linkCls}>Realtors &amp; Property Managers</Link></li>
              <li><Link to="/professionals" onClick={() => trackAnalyticsEvent('lane_click', { lane: 'landscaper', source: 'footer' })} className={linkCls}>Landscapers: Join the bench</Link></li>
              <li><Link to="/terms" className={linkCls}>Terms of Service</Link></li>
              <li><Link to="/refund" className={linkCls}>Refund Policy</Link></li>
              <li><Link to="/vendor-agreement" className={linkCls}>Vendor Agreement</Link></li>
            </ul>
          </div>

          {/* Support */}
          <div>
            <h3 className="text-white font-semibold text-sm mb-4">Support</h3>
            <ul>
              <li><a href="mailto:support.team@greenscapelux.com" className={linkCls}>Email Support</a></li>
              <li><Link to="/privacy" className={linkCls}>Privacy Policy</Link></li>
              <li><Link to="/sms-consent" className={linkCls}>SMS Consent</Link></li>
            </ul>
          </div>

          {/* Contact */}
          <div>
            <h3 className="text-white font-semibold text-sm mb-4">Contact</h3>
            <div className="space-y-2 mb-4">
              <p className="text-slate-300 text-sm">info@greenscapelux.com</p>
              <p className="text-slate-300 text-sm"><a href="tel:+19807463836" className={linkCls}>(980) 746-3836</a></p>
              <p className="text-slate-300 text-sm">support.team@greenscapelux.com</p>
            </div>
            
            {/* Social Media */}
            <div className="flex space-x-3">
              <a 
                href="https://www.facebook.com/GreenScapeLux"
                aria-label="GreenScape Lux on Facebook" 
                target="_blank" 
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-300 hover:text-emerald-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                <svg aria-hidden="true" className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
                </svg>
              </a>
              <a 
                href="https://www.instagram.com/greenscape_lux/"
                aria-label="GreenScape Lux on Instagram" 
                target="_blank" 
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-300 hover:text-emerald-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                <svg aria-hidden="true" className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
                </svg>
              </a>
            </div>
          </div>
        </div>

        {/* Bottom Section with CTA */}

        <div className="border-t border-emerald-500/15 pt-6">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-slate-400 text-sm text-center sm:text-left">
              © 2026 GreenScape Lux. All rights reserved.
            </p>

            {!isLandscaperDashboard && (
              <button
                onClick={() => navigate('/get-quote')}
                className="inline-flex min-h-[44px] items-center px-6 py-3 bg-emerald-500 text-black rounded-full font-bold text-sm hover:bg-emerald-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                Request a Quote
              </button>
            )}
          </div>
        </div>

      </div>
    </footer>
  );
};

export default Footer;
