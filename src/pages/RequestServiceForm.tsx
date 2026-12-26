import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import AppLayoutClean from '@/components/AppLayoutClean';
import AppLayout from '@/components/AppLayout';
import AnimatedBackground from '@/components/AnimatedBackground';
import Logo from '@/components/Logo';
import ServiceCheckboxList from '@/components/ServiceCheckboxList';
import { StandardizedButton } from '@/components/ui/standardized-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { 
  CalendarIcon, 
  RefreshCw, 
  MapPin, 
  ClipboardCheck, 
  Users, 
  ChevronDown, 
  ChevronUp,
  User,
  Check,
  AlertTriangle
} from 'lucide-react';
import { trackEvent, trackQuoteSubmission } from '@/lib/analytics';
import { getAttributionStamp, HEARD_FROM_OPTIONS } from '@/lib/sourceAttribution';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { calculatePriceEstimate } from '@/utils/quoteEstimator';
import GlobalNavigation from '@/components/navigation/GlobalNavigation';
import Breadcrumb from '@/components/navigation/Breadcrumb';
import { useAuth } from '@/contexts/AuthContext';
import { 
  parseQuoteSubmissionError, 
  validateAuthSession, 
  validateQuoteFields,
  formatQuoteError,
  type QuoteSubmissionError 
} from '@/lib/quoteSubmissionErrorHandler';
import { QuoteFormProgress, QUOTE_FORM_STEPS } from '@/components/quote/QuoteFormProgress';
import { uploadQuotePhotos } from '@/lib/quotePhotoUpload';

const isDev = import.meta.env.DEV || import.meta.env.MODE === 'development';


// =============================================================================

export type RequestServiceMode = 'guest' | 'client';

interface RequestServiceFormProps {
  mode: RequestServiceMode;
}

interface ValidationErrors {
  [key: string]: string;
}

interface ValidationRule {
  required?: boolean;
  pattern?: RegExp;
  message?: string;
}

interface ClientProfile {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
}

// =============================================================================
// VALIDATION RULES
// =============================================================================

const nameValidation: ValidationRule = { 
  required: true, 
  message: 'Please enter your full name' 
};

const emailValidation: ValidationRule = { 
  required: true, 
  pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, 
  message: 'Please enter a valid email address' 
};

const phoneValidation: ValidationRule = { 
  pattern: /^\(?([0-9]{3})\)?[-. ]?([0-9]{3})[-. ]?([0-9]{4})$/, 
  message: 'Please enter a valid phone number' 
};

const addressValidation: ValidationRule = { 
  required: true, 
  message: 'Please enter your service address' 
};

const validateField = (value: string, validation: ValidationRule): string | null => {
  if (validation.required && !value.trim()) {
    return validation.message || 'This field is required';
  }
  if (validation.pattern && value && !validation.pattern.test(value)) {
    return validation.message || 'Invalid format';
  }
  return null;
};

// =============================================================================
// FORM ERROR COMPONENT
// =============================================================================

const FormError: React.FC<{ error: string }> = ({ error }) => (
  <div className="text-red-400 text-sm mt-1.5 font-medium">{error}</div>
);

// =============================================================================
// MAIN COMPONENT
// =============================================================================

export default function RequestServiceForm({ mode }: RequestServiceFormProps) {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const serviceTypeRef = useRef<HTMLDivElement>(null);
  
  // Form state
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    propertyAddress: '',
    propertySize: '',
    serviceType: '',
    serviceFrequency: '',
    selectedServices: [] as string[],
    otherService: '',
    date: '',
    comments: '',
    heardFrom: '',
  });

  // UI state
  const [loading, setLoading] = useState(false);
  const [dataLoading, setDataLoading] = useState(mode === 'client');
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [touched, setTouched] = useState<{[key: string]: boolean}>({});
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [smsConsent, setSmsConsent] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const showStep = (n: number) => isDesktop || step === n;
  const [submissionError, setSubmissionError] = useState<QuoteSubmissionError | null>(null);
  const [propertyPhotos, setPropertyPhotos] = useState<{ file: File; previewUrl: string }[]>([]);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter(f => f.type.startsWith('image/'));
    setPropertyPhotos(prev => [...prev, ...files.map(file => ({ file, previewUrl: URL.createObjectURL(file) }))].slice(0, 6));
    e.target.value = '';
  };
  const removePhoto = (idx: number) => setPropertyPhotos(prev => {
    URL.revokeObjectURL(prev[idx].previewUrl);
    return prev.filter((_, i) => i !== idx);
  });
  
  // Client mode specific state
  const [contactSectionOpen, setContactSectionOpen] = useState(mode === 'guest');
  const [useDifferentAddress, setUseDifferentAddress] = useState(false);
  const [savedProfile, setSavedProfile] = useState<ClientProfile | null>(null);
  const [profileFieldsEdited, setProfileFieldsEdited] = useState<Set<string>>(new Set());

  // =============================================================================
  // CLIENT MODE: FETCH PROFILE DATA
  // =============================================================================

  useEffect(() => {
    if (mode !== 'client') {
      setDataLoading(false);
      return;
    }

    if (authLoading) return;

    if (!user) {
      // Redirect to login if not authenticated in client mode
      navigate('/portal-login');
      return;
    }

    const fetchClientProfile = async () => {
      try {
        console.log('[RequestServiceForm] Fetching client profile for user:', user.id);
        
        const { data: profileData, error } = await supabase
          .from('profiles')
          .select('first_name, last_name, email, phone, address')
          .eq('id', user.id)
          .maybeSingle();

        if (error) {
          console.error('[RequestServiceForm] Error fetching profile:', error);
        }

        const profile: ClientProfile = {
          firstName: profileData?.first_name || '',
          lastName: profileData?.last_name || '',
          email: profileData?.email || user.email || '',
          phone: profileData?.phone || '',
          address: profileData?.address || ''
        };

        setSavedProfile(profile);

        // Auto-fill form with profile data
        const fullName = `${profile.firstName} ${profile.lastName}`.trim();
        setFormData(prev => ({
          ...prev,
          name: fullName || user.user_metadata?.name || '',
          email: profile.email,
          phone: profile.phone,
          propertyAddress: profile.address
        }));

        console.log('[RequestServiceForm] Profile loaded successfully');
      } catch (err) {
        console.error('[RequestServiceForm] Error fetching client data:', err);
      } finally {
        setDataLoading(false);
      }
    };

    fetchClientProfile();
  }, [mode, authLoading, user, navigate]);

  // =============================================================================
  // CLIENT MODE: AUTO-FOCUS ON SERVICE TYPE
  // =============================================================================

  useEffect(() => {
    if (mode === 'client' && !dataLoading && serviceTypeRef.current) {
      // Small delay to ensure DOM is ready
      setTimeout(() => {
        serviceTypeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 300);
    }
  }, [mode, dataLoading]);

  // =============================================================================
  // TRACK FORM START
  // =============================================================================

  useEffect(() => {
    trackEvent('form_start', 'quote_form', mode === 'client' ? 'client_request_service' : 'guest_get_quote');
  }, [mode]);


  // =============================================================================
  // CALCULATE CURRENT FORM STEP (for progress indicator)
  // =============================================================================

  const currentFormStep = step;

  // =============================================================================
  // FORM VALIDATION
  // =============================================================================

  const validateForm = (): boolean => {
    const newErrors: ValidationErrors = {};
    
    const nameError = validateField(formData.name, nameValidation);
    if (nameError) newErrors.name = nameError;
    
    const emailError = validateField(formData.email, emailValidation);
    if (emailError) newErrors.email = emailError;
    
    if (formData.phone) {
      const phoneError = validateField(formData.phone, phoneValidation);
      if (phoneError) newErrors.phone = phoneError;
    }
    
    const addressError = validateField(formData.propertyAddress, addressValidation);
    if (addressError) newErrors.propertyAddress = addressError;
    
    if (formData.selectedServices.length === 0 && !formData.otherService) {
      newErrors.services = 'Please select at least one service';
    }
    
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateStep = (n: number): boolean => {
    const e: ValidationErrors = {};
    if (n === 1) {
      const a = validateField(formData.name, nameValidation); if (a) e.name = a;
      const b = validateField(formData.email, emailValidation); if (b) e.email = b;
      if (formData.phone) { const c = validateField(formData.phone, phoneValidation); if (c) e.phone = c; }
    }
    if (n === 2) {
      if (!formData.serviceType) e.serviceType = 'Please select a service type';
      if (formData.selectedServices.length === 0 && !formData.otherService) e.services = 'Please select at least one service';
    }
    if (n === 3) { const a = validateField(formData.propertyAddress, addressValidation); if (a) e.propertyAddress = a; }
    setErrors(prev => ({ ...prev, ...e }));
    return Object.keys(e).length === 0;
  };
  const goNext = () => { if (validateStep(step)) { setStep(Math.min(4, step + 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); } };
  const goBack = () => { setStep(Math.max(1, step - 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  // =============================================================================
  // FORM HANDLERS
  // =============================================================================

  const handleChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setTouched(prev => ({ ...prev, [field]: true }));
    
    // Track profile field edits in client mode
    if (mode === 'client' && ['name', 'email', 'phone', 'propertyAddress'].includes(field)) {
      setProfileFieldsEdited(prev => new Set(prev).add(field));
    }
    
    if (touched[field]) {
      const newErrors = { ...errors };
      delete newErrors[field];
      setErrors(newErrors);
    }
  };

  const handleServiceChange = (service: string, checked: boolean) => {
    const newServices = checked
      ? [...formData.selectedServices, service]
      : formData.selectedServices.filter(s => s !== service);
    
    setFormData(prev => ({ ...prev, selectedServices: newServices }));
    setTouched(prev => ({ ...prev, services: true }));
    
    trackEvent(checked ? 'service_selected' : 'service_deselected', 'quote_form', service);
    
    if (newServices.length > 0 || formData.otherService) {
      const newErrors = { ...errors };
      delete newErrors.services;
      setErrors(newErrors);
    }
  };

  const handleUseDifferentAddress = () => {
    setUseDifferentAddress(true);
    setFormData(prev => ({ ...prev, propertyAddress: '' }));
  };

  const handleUseSavedAddress = () => {
    setUseDifferentAddress(false);
    if (savedProfile) {
      setFormData(prev => ({ ...prev, propertyAddress: savedProfile.address }));
    }
  };

  // =============================================================================
  // SAVE PROFILE UPDATES (CLIENT MODE)
  // =============================================================================

  const saveProfileUpdates = async () => {
    if (mode !== 'client' || !user || profileFieldsEdited.size === 0) return;

    try {
      const updates: Record<string, string> = {};
      
      if (profileFieldsEdited.has('name')) {
        const nameParts = formData.name.trim().split(' ');
        updates.first_name = nameParts[0] || '';
        updates.last_name = nameParts.slice(1).join(' ') || '';
      }
      if (profileFieldsEdited.has('email')) {
        updates.email = formData.email;
      }
      if (profileFieldsEdited.has('phone')) {
        updates.phone = formData.phone;
      }
      if (profileFieldsEdited.has('propertyAddress') && !useDifferentAddress) {
        updates.address = formData.propertyAddress;
      }

      if (Object.keys(updates).length > 0) {
        console.log('[RequestServiceForm] Saving profile updates:', updates);
        await supabase
          .from('profiles')
          .update(updates)
          .eq('id', user.id);
      }
    } catch (err) {
      console.error('[RequestServiceForm] Error saving profile updates:', err);
      // Non-critical - don't block form submission
    }
  };

  // =============================================================================
  // FORM SUBMISSION
  // =============================================================================

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Clear previous errors
    setSubmissionError(null);
    setErrors({});
    
    if (loading) {
      console.log('⚠️ Submission already in progress, ignoring...');
      return;
    }
    
    const allFields = ['name', 'email', 'phone', 'propertyAddress', 'services'];
    setTouched(allFields.reduce((acc, field) => ({ ...acc, [field]: true }), {}));
    
    if (!validateForm()) {
      if (!formData.name.trim() || !formData.email.trim()) setStep(1);
      else if (formData.selectedServices.length === 0 && !formData.otherService) setStep(2);
      else if (!formData.propertyAddress.trim()) setStep(3);
      console.log('❌ Form validation failed');
      return;
    }
    
    // For client mode, validate auth session before submission
    if (mode === 'client') {
      console.log('🔐 Validating auth session for client mode...');
      const sessionValidation = await validateAuthSession(user, supabase);
      if (!sessionValidation.valid) {
        console.error('❌ Auth session validation failed:', sessionValidation.error);
        setErrors({ submit: sessionValidation.error || 'Please sign in again to continue.' });
        return;
      }
      console.log('✅ Auth session valid');
    }
    
    // Pre-submission field validation
    const fieldValidation = validateQuoteFields({
      name: formData.name,
      email: formData.email,
      propertyAddress: formData.propertyAddress,
      selectedServices: formData.selectedServices,
      otherService: formData.otherService
    });
    
    if (!fieldValidation.valid) {
      console.error('❌ Field validation failed:', fieldValidation.errors);
      setErrors(fieldValidation.errors);
      return;
    }
    
    console.log('🚀 Starting estimate request submission...');
    setLoading(true);
    
    // Track submission success separately to ensure navigation only happens on success
    let submissionSuccessful = false;
    let photoWarning: string | null = null;
    
    try {
      const allServices = [...formData.selectedServices];
      if (formData.otherService) allServices.push(formData.otherService);
      
      // Calculate internal estimate for admin review (NOT shown to user)
      const internalEstimate = calculatePriceEstimate({
        services: allServices,
        zipCode: formData.propertyAddress,
        preferredDate: formData.date,
        comments: formData.comments,
        propertySize: formData.propertySize
      });
      
      console.log('📝 Submitting estimate request via Edge Function...', {
        name: formData.name,
        email: formData.email,
        services: allServices,
        mode,
        userId: mode === 'client' && user ? user.id : null
      });
      
      // Get the current session for authenticated requests
      // CRITICAL: Supabase edge functions require BOTH Authorization AND apikey headers
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://mwvcbedvnimabfwubazz.supabase.co';
      const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im13dmNiZWR2bmltYWJmd3ViYXp6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDg1NjIyMzksImV4cCI6MjA2NDEzODIzOX0.koz-XZMMXUk2XfXwRvar5UqQSZVK5WTtFfmPZ0HskSY';
      
      let authHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'apikey': anonKey  // REQUIRED: Supabase edge functions need the apikey header
      };
      
      if (mode === 'client' && user) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          authHeaders['Authorization'] = `Bearer ${session.access_token}`;
          console.log('🔐 Including auth token in request');
        } else {
          console.warn('⚠️ No access token available for authenticated user');
        }
      }
      
      // Use the public endpoint that works for both guests and authenticated users
      const edgeFunctionUrl = `${supabaseUrl}/functions/v1/create-quote-and-job-public`;
      
      const requestPayload = {
        name: formData.name,
        email: formData.email,
        phone: formData.phone || null,
        property_address: formData.propertyAddress,
        property_size: formData.propertySize || null,
        service_type: formData.serviceType || null,
        service_frequency: formData.serviceFrequency || null,
        preferred_date: formData.date || null,
        services: allServices,
        comments: formData.comments || null,
        sms_consent: smsConsent,
        sms_consent_at: smsConsent ? new Date().toISOString() : null,
        sms_consent_version: '2026-12-16-v1',
        // Source attribution (Dec 26, 2026): first-touch UTMs/referrer
        // captured on landing, plus the optional self-reported answer.
        // Never required, never blocks submission.
        heard_from: formData.heardFrom || null,
        ...getAttributionStamp(formData.heardFrom || null),
        internal_estimate: internalEstimate,
        // Include user_id for client mode to link the request
        user_id: mode === 'client' && user ? user.id : null
      };
      
      // Log full payload in dev mode
      if (isDev) {
        console.log('[DEV] Full request payload:', JSON.stringify(requestPayload, null, 2));
        console.log('[DEV] Request headers:', JSON.stringify({ ...authHeaders, apikey: '[REDACTED]' }));
        console.log('[DEV] Edge function URL:', edgeFunctionUrl);
      }
      
      const response = await fetch(edgeFunctionUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(requestPayload)
      });



      const responseData = await response.json();

      // Log full response in dev mode
      if (isDev) {
        console.log('[DEV] Edge Function Response:', {
          status: response.status,
          ok: response.ok,
          data: responseData
        });
      }

      if (!response.ok) {
        // Parse the error using our error handler
        const parsedError = parseQuoteSubmissionError({
          code: responseData.code || response.status.toString(),
          message: responseData.error || responseData.message || 'Failed to create quote',
          details: responseData.details
        });
        
        setSubmissionError(parsedError);
        
        const formattedError = formatQuoteError(parsedError);
        
        // Show detailed error in dev mode
        if (isDev && formattedError.devInfo) {
          console.error('[DEV] Quote submission error:', formattedError.devInfo);
        }
        
        throw new Error(formattedError.message);
      }
      
      // Verify the response indicates success
      if (!responseData.success && !responseData.quoteId) {
        const parsedError = parseQuoteSubmissionError({
          message: 'Quote creation did not return success confirmation',
          details: JSON.stringify(responseData)
        });
        setSubmissionError(parsedError);
        throw new Error('Unable to confirm quote was created. Please try again.');
      }
      
      console.log('✅ Estimate request created successfully:', responseData);
      
      // Mark submission as successful ONLY after confirmed success
      submissionSuccessful = true;

      // Attach property photos (graceful: quote stands if upload fails,
      // user is told on the thank-you page). Backend: upload-quote-photos.
      if (propertyPhotos.length > 0) {
        const photoResult = await uploadQuotePhotos({
          supabaseUrl, anonKey,
          quoteId: responseData.quoteId || responseData.quote_id || '',
          jobId: responseData.jobId || responseData.job_id || '',
          email: formData.email,
          files: propertyPhotos.map(p => p.file),
        });
        if (!photoResult.ok) {
          photoWarning = 'Your estimate request was received, but your photos did not upload. You can reply to our confirmation email with the photos attached.';
          console.warn('Photo upload failed (quote saved):', photoResult.error);
        }
      }

      // Save profile updates if in client mode (non-blocking)
      saveProfileUpdates().catch(err => {
        console.warn('⚠️ Profile update failed (non-critical):', err);
      });

      // Send email notification (fire-and-forget, non-blocking)
      // Note: supabaseUrl and anonKey already defined above
      const emailPayload = {
        type: 'quote_confirmation',
        to: formData.email,
        data: {
          name: formData.name,
          email: formData.email,
          phone: formData.phone || '',
          propertyAddress: formData.propertyAddress,
          propertySize: formData.propertySize || '',
          serviceType: formData.serviceType || '',
          services: allServices,
          date: formData.date || '',
          comments: formData.comments || ''
        }
      };
      
      // Fire-and-forget email - don't block navigation
      fetch(`${supabaseUrl}/functions/v1/unified-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${anonKey}`,
          'apikey': anonKey || ''
        },
        body: JSON.stringify(emailPayload)
      })
      .then(async (emailResponse) => {

        const data = await emailResponse.json();
        if (emailResponse.ok && data.success) {
          console.log('✅ Email sent successfully');
        } else {
          console.warn('⚠️ Email failed (request still saved):', data);
        }
      })
      .catch((emailError) => {
        console.warn('⚠️ Email request failed (request still saved):', emailError.message);
      });

      trackQuoteSubmission(allServices);
      
      // Reset form
      setFormData({
        name: '',
        email: '',
        phone: '',
        propertyAddress: '',
        propertySize: '',
        serviceType: '',
        serviceFrequency: '',
        selectedServices: [],
        otherService: '',
        date: '',
        comments: '',
        heardFrom: '',
      });
      propertyPhotos.forEach(p => URL.revokeObjectURL(p.previewUrl));
      setPropertyPhotos([]);

    } catch (err: any) {
      console.error('❌ Estimate request submission error:', err);
      
      // If we haven't already set a parsed error, parse it now
      if (!submissionError) {
        const parsedError = parseQuoteSubmissionError(err);
        setSubmissionError(parsedError);
        
        const formattedError = formatQuoteError(parsedError);
        setErrors({ 
          submit: formattedError.message,
          ...(isDev && formattedError.devInfo ? { devInfo: formattedError.devInfo } : {})
        });
      } else {
        setErrors({ submit: err.message || 'Failed to submit estimate request. Please try again.' });
      }
      
      // Ensure we don't navigate on error
      submissionSuccessful = false;
    } finally {
      console.log('🔄 Resetting loading state');
      setLoading(false);
      
      // CRITICAL: Only navigate to thank you page if submission was confirmed successful
      if (submissionSuccessful) {
        console.log('✅ Submission confirmed successful, navigating to thank you page');
        navigate('/thank-you', { state: { photoWarning } });
      } else {
        console.log('❌ Submission failed, staying on form');
      }
    }
  };



  // =============================================================================
  // LOADING STATES
  // =============================================================================

  const LayoutWrapper = mode === 'client' ? AppLayout : AppLayoutClean;

  if (authLoading && mode === 'client') {
    return (
      <LayoutWrapper>
        <AnimatedBackground />
        {/* Mobile: 100dvh for iOS Safari | Desktop: 100vh for stability */}
        <div className="relative z-10 flex items-center justify-center min-h-[100dvh] md:min-h-screen bg-gray-950">

          <div className="flex flex-col items-center gap-4">
            <RefreshCw className="h-8 w-8 text-emerald-400 animate-spin" />
            <p className="text-white/50 text-sm">Loading...</p>
          </div>
        </div>
      </LayoutWrapper>
    );
  }

  if (dataLoading) {
    return (
      <LayoutWrapper>
        <AnimatedBackground />
        {/* Mobile: 100dvh for iOS Safari | Desktop: 100vh for stability */}
        <div className="relative z-10 flex items-center justify-center min-h-[100dvh] md:min-h-screen bg-gray-950">

          <div className="flex flex-col items-center gap-4">
            <RefreshCw className="h-8 w-8 text-emerald-400 animate-spin" />
            <p className="text-white/50 text-sm">
              {mode === 'client' ? 'Loading your information...' : 'Loading estimate form...'}
            </p>
          </div>
        </div>
      </LayoutWrapper>
    );
  }


  // =============================================================================
  // RENDER
  // =============================================================================

  return (
    <LayoutWrapper>
      <AnimatedBackground />
      {/* 
        Mobile/Desktop viewport height strategy:
        - Mobile (default): min-h-[100dvh] for iOS Safari compatibility (handles address bar/toolbar)
        - Desktop (md:+): min-h-screen (100vh) for stable, predictable centering
        
        This prevents:
        - iOS Safari content shift when address bar shows/hides
        - Desktop layout instability from dvh on browsers that handle it differently
        
        w-full and max-w-full prevent iOS auto-reflow issues
      */}
      <div className={cn(
        "relative z-10 flex flex-col w-full max-w-full items-center px-4 sm:px-6",

        // Mobile: 100dvh for iOS Safari | Desktop: 100vh for stability
        "min-h-[100dvh] md:min-h-screen",
        // On mobile: align to top with padding; on desktop: center vertically
        mode === 'client' 
          ? "pt-20 pb-10 md:pt-24 md:justify-center" 
          : "pt-8 pb-10 md:py-8 md:justify-center"
      )}>



        {/* Navigation - Guest mode only */}
        {mode === 'guest' && (
          <div className="w-full max-w-4xl mb-8">
            <GlobalNavigation />
            <Breadcrumb
              items={[
                { label: 'Home', path: '/' },
                { label: 'Request Estimate', path: '/get-quote', isActive: true }
              ]}
              className="mt-2"
            />
          </div>
        )}
        
        <div className="mb-8">
          <Logo size="large" />
        </div>

        {/* Trust Indicators */}
        <div className="w-full max-w-4xl mb-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="flex items-center gap-3 bg-white/[0.02] border border-green-400/20 rounded-2xl p-5 transition-all duration-150 hover:bg-white/5 hover:border-green-400/30 active:bg-white/10 active:scale-[0.98]">
              <div className="p-2.5 bg-emerald-500/10 rounded-xl">
                <MapPin className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <p className="text-white font-semibold text-sm">Property Evaluation</p>
                <p className="text-white/50 text-xs mt-0.5">We assess your specific site</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white/[0.02] border border-green-400/20 rounded-2xl p-5 transition-all duration-150 hover:bg-white/5 hover:border-green-400/30 active:bg-white/10 active:scale-[0.98]">
              <div className="p-2.5 bg-emerald-500/10 rounded-xl">
                <ClipboardCheck className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <p className="text-white font-semibold text-sm">Professional Review</p>
                <p className="text-white/50 text-xs mt-0.5">Expert estimate within 24-48 hrs</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white/[0.02] border border-green-400/20 rounded-2xl p-5 transition-all duration-150 hover:bg-white/5 hover:border-green-400/30 active:bg-white/10 active:scale-[0.98]">
              <div className="p-2.5 bg-emerald-500/10 rounded-xl">
                <Users className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <p className="text-white font-semibold text-sm">Tailored Pricing</p>
                <p className="text-white/50 text-xs mt-0.5">Based on your property needs</p>
              </div>
            </div>
          </div>
        </div>

        <Card className="w-full max-w-4xl bg-black/90 border border-green-400/20 shadow-2xl shadow-emerald-500/10 backdrop-blur-xl rounded-2xl hover:border-green-400/30 transition-colors duration-300">

          <CardHeader className="text-center space-y-4 px-6 sm:px-8 pt-8">
            {/* Progress Indicator - Mobile-first */}
            <div className="mb-2 md:hidden">
              <QuoteFormProgress 
                currentStep={currentFormStep} 
                totalSteps={4}
                steps={QUOTE_FORM_STEPS}
              />
            </div>
            
            <CardTitle className="text-2xl sm:text-3xl md:text-4xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 to-emerald-500 mb-2 leading-tight">
              Get Your Landscaping Estimate
            </CardTitle>
            <p className="text-white/50 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed">
              Tell us about your property and we'll prepare a detailed estimate within 24-48 hours.
            </p>
          </CardHeader>
          <CardContent className="px-6 sm:px-8 pb-8">

            {/* Enhanced Error Display */}
            {(errors.submit || submissionError) && (
              <div className="mb-8 p-5 bg-red-500/10 border border-red-500/20 rounded-2xl">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-red-500/10 rounded-xl">
                    <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0" />
                  </div>
                  <div className="flex-1">
                    <p className="text-red-300 font-medium text-sm">
                      {errors.submit || submissionError?.message || 'An error occurred'}
                    </p>
                    {/* Show error code and details in dev mode */}
                    {isDev && submissionError && (
                      <div className="mt-3 p-3 bg-red-950/50 rounded-xl text-xs font-mono text-red-400">
                        <p>Code: {submissionError.code || 'N/A'}</p>
                        {submissionError.details && <p>Details: {submissionError.details}</p>}
                        <p>Auth Error: {submissionError.isAuthError ? 'Yes' : 'No'}</p>
                        <p>RLS Error: {submissionError.isRLSError ? 'Yes' : 'No'}</p>
                        <p>Retryable: {submissionError.isRetryable ? 'Yes' : 'No'}</p>
                      </div>
                    )}
                    {/* Show retry suggestion if applicable */}
                    {submissionError?.isRetryable && (
                      <p className="text-red-400/70 text-sm mt-2">
                        {submissionError.isAuthError 
                          ? 'Please sign out and sign back in, then try again.'
                          : 'Please try again in a moment.'}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-8">

              {showStep(1) && (<>
                            {/* ============================================================= */}
              {/* CONTACT INFORMATION SECTION */}
              {/* ============================================================= */}
              
              {mode === 'guest' ? (
                // GUEST MODE: Full contact section, always visible
                <div className="space-y-5">
                  <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                    {isDesktop ? '1. Contact' : 'Contact Information'}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                      <Label htmlFor="name" className="text-white/70 font-medium text-sm">Full Name *</Label>
                      <Input
                        id="name"
                        type="text"
                        value={formData.name}
                        onChange={(e) => handleChange('name', e.target.value)}
                        className={cn(
                          "mt-2 bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                          errors.name ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                        )}
                        placeholder="Enter your full name"
                      />
                      {errors.name && <FormError error={errors.name} />}
                    </div>

                    <div>
                      <Label htmlFor="email" className="text-white/70 font-medium text-sm">Email Address *</Label>
                      <Input
                        id="email"
                        type="email"
                        value={formData.email}
                        onChange={(e) => handleChange('email', e.target.value)}
                        className={cn(
                          "mt-2 bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                          errors.email ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                        )}
                        placeholder="you@example.com"
                      />
                      {errors.email && <FormError error={errors.email} />}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                      <Label htmlFor="phone" className="text-white/70 font-medium text-sm">Phone Number</Label>
                      <Input
                        id="phone"
                        type="tel"
                        value={formData.phone}
                        onChange={(e) => handleChange('phone', e.target.value)}
                        className={cn(
                          "mt-2 bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                          errors.phone ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                        )}
                        placeholder="(123) 456-7890"
                      />
                      {errors.phone && <FormError error={errors.phone} />}
                      <label htmlFor="sms-consent-1" className="flex items-start gap-2 mt-3 cursor-pointer">
                        <input id="sms-consent-1" type="checkbox" checked={smsConsent} onChange={(e) => setSmsConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500" />
                        <span className="text-white/60 text-xs leading-relaxed">I agree to receive calls and text messages from GreenScape Lux about my quote, scheduling, and job updates at the number above. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. See our <a href="/sms-consent" target="_blank" rel="noreferrer" className="underline text-emerald-400">SMS Consent</a> and <a href="/privacy" target="_blank" rel="noreferrer" className="underline text-emerald-400">Privacy Policy</a>.</span>
                      </label>
                    </div>

                    <div>
                      <Label htmlFor="date" className="text-white/70 font-medium text-sm">Preferred Start Date</Label>
                      <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            className={cn(
                              "mt-2 w-full justify-start text-left font-normal bg-white/[0.04] border-white/[0.08] text-white hover:bg-white/[0.06] hover:text-white rounded-xl transition-all duration-200",
                              !formData.date && "text-white/40"
                            )}
                          >
                            <CalendarIcon className="mr-2 h-4 w-4 text-emerald-400" />
                            {formData.date ? (
                              new Date(formData.date + 'T00:00:00').toLocaleDateString('en-US', {
                                month: 'long',
                                day: 'numeric',
                                year: 'numeric'
                              })
                            ) : (
                              <span>Pick a date</span>
                            )}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0 bg-gray-900 border-white/10 rounded-xl" align="start">
                          <Calendar
                            mode="single"
                            selected={formData.date ? new Date(formData.date + 'T00:00:00') : undefined}
                            onSelect={(date) => {
                              if (date) {
                                const formattedDate = date.toISOString().split('T')[0];
                                handleChange('date', formattedDate);
                                setCalendarOpen(false);
                              }
                            }}
                            disabled={(date) => date < new Date(new Date().setHours(0, 0, 0, 0))}
                            initialFocus
                            className="rounded-xl"
                          />
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                </div>
              ) : (
                // CLIENT MODE: Collapsible contact section with pre-filled data
                <Collapsible open={contactSectionOpen} onOpenChange={setContactSectionOpen}>
                  <div className="space-y-4">
                    <CollapsibleTrigger asChild>
                      <button
                        type="button"
                        className="w-full flex items-center justify-between text-left group active:scale-[0.99] transition-transform duration-100"
                      >
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 bg-emerald-500/10 rounded-xl">
                            <User className="w-5 h-5 text-emerald-400" />
                          </div>
                          <div>
                            <h3 className="text-emerald-400 font-semibold text-base flex items-center gap-2">
                              Contact Info
                              <div className="flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400 text-xs font-medium">Ready</span>
                              </div>
                            </h3>
                            <p className="text-white/40 text-sm mt-0.5">
                              Pulled from your profile
                            </p>
                          </div>
                        </div>
                        <div className="p-2 rounded-xl bg-white/[0.04] group-hover:bg-white/[0.06] transition-colors">
                          {contactSectionOpen ? (
                            <ChevronUp className="w-5 h-5 text-white/40" />
                          ) : (
                            <ChevronDown className="w-5 h-5 text-white/40" />
                          )}
                        </div>
                      </button>
                    </CollapsibleTrigger>

                    {/* Summary when collapsed - 3 column grid */}
                    {!contactSectionOpen && (
                      <div className="ml-[52px] p-4 bg-white/[0.02] rounded-xl border border-green-400/20 opacity-85">

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          <div className="space-y-1">
                            <span className="text-white/40 text-xs uppercase tracking-wide">Name</span>
                            <p className="text-white/80 font-medium text-sm">{formData.name || 'Not set'}</p>
                          </div>
                          <div className="space-y-1">
                            <span className="text-white/40 text-xs uppercase tracking-wide">Email</span>
                            <p className="text-white/80 font-medium text-sm">{formData.email || 'Not set'}</p>
                          </div>
                          <div className="space-y-1">
                            <span className="text-white/40 text-xs uppercase tracking-wide">Phone</span>
                            <p className="text-white/80 font-medium text-sm">{formData.phone || 'Not set'}</p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Expanded inputs - matching 3 column grid */}
                    <CollapsibleContent className="space-y-4">
                      <div className="ml-[52px] p-5 bg-white/[0.02] rounded-xl border border-green-400/20">

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="name" className="text-white/40 text-xs uppercase tracking-wide">Name *</Label>
                            <Input
                              id="name"
                              type="text"
                              value={formData.name}
                              onChange={(e) => handleChange('name', e.target.value)}
                              className={cn(
                                "bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                                errors.name ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                              )}
                              placeholder="Enter your full name"
                            />
                            {errors.name && <FormError error={errors.name} />}
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="email" className="text-white/40 text-xs uppercase tracking-wide">Email *</Label>
                            <Input
                              id="email"
                              type="email"
                              value={formData.email}
                              onChange={(e) => handleChange('email', e.target.value)}
                              className={cn(
                                "bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                                errors.email ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                              )}
                              placeholder="you@example.com"
                            />
                            {errors.email && <FormError error={errors.email} />}
                          </div>

                          <div className="space-y-2">
                            <Label htmlFor="phone" className="text-white/40 text-xs uppercase tracking-wide">Phone</Label>
                            <Input
                              id="phone"
                              type="tel"
                              value={formData.phone}
                              onChange={(e) => handleChange('phone', e.target.value)}
                              className={cn(
                                "bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                                errors.phone ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                              )}
                              placeholder="(123) 456-7890"
                            />
                            {errors.phone && <FormError error={errors.phone} />}
                      <label htmlFor="sms-consent-2" className="flex items-start gap-2 mt-3 cursor-pointer">
                        <input id="sms-consent-2" type="checkbox" checked={smsConsent} onChange={(e) => setSmsConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500" />
                        <span className="text-white/60 text-xs leading-relaxed">I agree to receive calls and text messages from GreenScape Lux about my quote, scheduling, and job updates at the number above. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. See our <a href="/sms-consent" target="_blank" rel="noreferrer" className="underline text-emerald-400">SMS Consent</a> and <a href="/privacy" target="_blank" rel="noreferrer" className="underline text-emerald-400">Privacy Policy</a>.</span>
                      </label>
                          </div>
                        </div>
                      </div>
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              )}

              {/* Section Divider */}
              <div className="border-t border-white/[0.04]" />

              </>)}
              {showStep(2) && (<>
                            {/* ============================================================= */}
              {/* SERVICE TYPE SECTION */}
              {/* ============================================================= */}
              
              <div className="space-y-5" ref={serviceTypeRef}>
                <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                  {isDesktop ? '2. Type' : 'Service Type'}
                </h3>
                
                <RadioGroup 
                  value={formData.serviceType} 
                  onValueChange={(value) => handleChange('serviceType', value)}
                  className="grid grid-cols-1 md:grid-cols-2 gap-4"
                >
                  <div className={cn(
                    "flex items-center space-x-3 p-5 rounded-2xl border cursor-pointer transition-all duration-150 active:scale-[0.98]",
                    formData.serviceType === 'one-time' 
                      ? "border-green-400/40 bg-green-500/10 shadow-[0_0_10px_rgba(34,197,94,0.25)]" 
                      : "border-green-400/20 hover:border-green-400/30 hover:bg-white/5 active:bg-white/10 bg-white/[0.02]"
                  )}>
                    <RadioGroupItem value="one-time" id="one-time" />
                    <Label htmlFor="one-time" className="text-white cursor-pointer font-medium">One-time service</Label>
                  </div>
                  <div className={cn(
                    "flex items-center space-x-3 p-5 rounded-2xl border cursor-pointer transition-all duration-150 active:scale-[0.98]",
                    formData.serviceType === 'ongoing' 
                      ? "border-green-400/40 bg-green-500/10 shadow-[0_0_10px_rgba(34,197,94,0.25)]" 
                      : "border-green-400/20 hover:border-green-400/30 hover:bg-white/5 active:bg-white/10 bg-white/[0.02]"
                  )}>
                    <RadioGroupItem value="ongoing" id="ongoing" />
                    <Label htmlFor="ongoing" className="text-white cursor-pointer font-medium">Ongoing maintenance</Label>
                  </div>

                </RadioGroup>


                {errors.serviceType && <FormError error={errors.serviceType} />}
                {formData.serviceType === 'ongoing' && (
                  <div className="pl-5 border-l-2 border-emerald-500/20 mt-5">
                    <Label className="text-white/60 font-medium text-sm mb-3 block">Preferred Frequency</Label>
                    <RadioGroup 
                      value={formData.serviceFrequency} 
                      onValueChange={(value) => handleChange('serviceFrequency', value)}
                      className="flex flex-wrap gap-3"
                    >
                      {['weekly', 'bi-weekly', 'monthly'].map((freq) => (
                        <div 
                          key={freq}
                          className={cn(
                            "flex items-center space-x-2 px-4 py-2.5 rounded-xl border cursor-pointer transition-all duration-150 active:scale-[0.97]",
                            formData.serviceFrequency === freq
                              ? "border-green-400/40 bg-green-500/10 shadow-[0_0_10px_rgba(34,197,94,0.25)]"
                              : "border-green-400/20 bg-white/[0.02] hover:border-green-400/30 hover:bg-white/5 active:bg-white/10"
                          )}
                        >
                          <RadioGroupItem value={freq} id={freq} />
                          <Label htmlFor={freq} className="text-white/80 cursor-pointer text-sm capitalize">
                            {freq === 'bi-weekly' ? 'Bi-weekly' : freq.charAt(0).toUpperCase() + freq.slice(1)}
                          </Label>
                        </div>
                      ))}

                    </RadioGroup>
                  </div>
                )}
              </div>

              {/* Section Divider */}
              <div className="border-t border-white/[0.04]" />

              {/* ============================================================= */}
              {/* PREFERRED START DATE - Always visible in client mode */}
              {/* ============================================================= */}
              
              {mode === 'client' && (
                <>
                  <div className="space-y-4">
                    <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                      Preferred Start Date
                    </h3>
                    <div className="max-w-sm">
                      <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            className={cn(
                              "w-full justify-start text-left font-normal bg-white/[0.04] border-white/[0.08] text-white hover:bg-white/[0.06] hover:text-white hover:border-white/[0.12] rounded-xl transition-all duration-200",
                              !formData.date && "text-white/40"
                            )}
                          >
                            <CalendarIcon className="mr-2 h-4 w-4 text-emerald-400" />
                            {formData.date ? (
                              new Date(formData.date + 'T00:00:00').toLocaleDateString('en-US', {
                                weekday: 'long',
                                month: 'long',
                                day: 'numeric',
                                year: 'numeric'
                              })
                            ) : (
                              <span>Select a preferred start date</span>
                            )}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0 bg-gray-900 border-white/10 rounded-xl" align="start">
                          <Calendar
                            mode="single"
                            selected={formData.date ? new Date(formData.date + 'T00:00:00') : undefined}
                            onSelect={(date) => {
                              if (date) {
                                const formattedDate = date.toISOString().split('T')[0];
                                handleChange('date', formattedDate);
                                setCalendarOpen(false);
                              }
                            }}
                            disabled={(date) => date < new Date(new Date().setHours(0, 0, 0, 0))}
                            initialFocus
                            className="rounded-xl"
                          />
                        </PopoverContent>
                      </Popover>
                      <p className="text-xs text-white/40 mt-2">
                        Optional — let us know when you'd like to start.
                      </p>
                    </div>
                  </div>

                  {/* Section Divider */}
                  <div className="border-t border-white/[0.04]" />
                </>
              )}



                            {/* ============================================================= */}
              {/* SERVICES SELECTION */}
              {/* ============================================================= */}
              
              <div className="space-y-5">
                <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                  {isDesktop ? '3. Services' : 'Services Needed *'}
                </h3>
                <div className={`${errors.services ? 'ring-2 ring-red-500/40 rounded-2xl' : ''}`}>
                  <ServiceCheckboxList
                    selectedServices={formData.selectedServices}
                    otherService={formData.otherService}
                    onServiceChange={handleServiceChange}
                    onOtherServiceChange={(value) => handleChange('otherService', value)}
                  />
                </div>
                {errors.services && <FormError error={errors.services} />}
              </div>

              {/* Section Divider */}
              <div className="border-t border-white/[0.04]" />

              </>)}
              {showStep(3) && (<>
                            {/* ============================================================= */}
              {/* PROPERTY INFORMATION */}
              {/* ============================================================= */}
              
              <div className="space-y-5">
                <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                  {isDesktop ? '4. Property' : 'Property Information'}
                </h3>
                
                {/* Service Address - Different handling for client vs guest */}
                {mode === 'client' && savedProfile?.address && !useDifferentAddress ? (
                  // Client mode with saved address
                  <div>
                    <Label className="text-white/70 font-medium text-sm">Service Address *</Label>
                    <div className="mt-2 p-5 bg-white/[0.02] border border-green-400/20 rounded-2xl">

                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-3">
                          <div className="p-2 bg-emerald-500/10 rounded-xl">
                            <MapPin className="w-5 h-5 text-emerald-400 flex-shrink-0" />
                          </div>
                          <div>
                            <p className="text-white font-medium text-sm">{formData.propertyAddress}</p>
                            <p className="text-white/40 text-xs mt-0.5">From your profile</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleUseDifferentAddress}
                          className="text-sm text-emerald-400 hover:text-emerald-300 transition-colors font-medium"
                        >
                          Change
                        </button>
                      </div>
                    </div>
                    {errors.propertyAddress && <FormError error={errors.propertyAddress} />}
                  </div>
                ) : (
                  // Guest mode OR client using different address
                  <div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="propertyAddress" className="text-white/70 font-medium text-sm">Service Address *</Label>
                      {mode === 'client' && useDifferentAddress && savedProfile?.address && (
                        <button
                          type="button"
                          onClick={handleUseSavedAddress}
                          className="text-sm text-emerald-400 hover:text-emerald-300 transition-colors font-medium"
                        >
                          Use saved address
                        </button>
                      )}
                    </div>
                    <Input
                      id="propertyAddress"
                      type="text"
                      value={formData.propertyAddress}
                      onChange={(e) => handleChange('propertyAddress', e.target.value)}
                      className={cn(
                        "mt-2 bg-white/[0.04] text-white rounded-xl border transition-all duration-200",
                        errors.propertyAddress ? 'border-red-500/60' : 'border-white/[0.08] focus:border-emerald-500/50'
                      )}
                      placeholder="123 Main Street, City, State, ZIP"
                    />
                    {errors.propertyAddress && <FormError error={errors.propertyAddress} />}
                    <p className="text-xs text-white/40 mt-2">
                      <span className="md:hidden">Helps us evaluate your property for accurate pricing.</span>
                      <span className="hidden md:inline">Include city, state, and ZIP so we can locate your property and prepare an accurate estimate.</span>
                    </p>
                  </div>
                )}

                <div>
                  <Label htmlFor="propertySize" className="text-white/70 font-medium text-sm">
                    Approximate Property Size
                    <span className="text-white/40 font-normal ml-2">(helps us price your job)</span>
                  </Label>
                  <Select 
                    value={formData.propertySize} 
                    onValueChange={(value) => handleChange('propertySize', value)}
                  >
                    <SelectTrigger className="mt-2 bg-white/[0.04] border-white/[0.08] text-white rounded-xl hover:border-white/[0.12] transition-all duration-200">
                      <SelectValue placeholder="Select approximate lot size" />
                    </SelectTrigger>
                    <SelectContent className="bg-gray-900 border-white/10 rounded-xl">
                      <SelectItem value="under-quarter" className="text-white hover:bg-white/[0.06] rounded-lg">
                        Under 1/4 acre
                      </SelectItem>
                      <SelectItem value="quarter-half" className="text-white hover:bg-white/[0.06] rounded-lg">
                        1/4 - 1/2 acre
                      </SelectItem>
                      <SelectItem value="half-one" className="text-white hover:bg-white/[0.06] rounded-lg">
                        1/2 - 1 acre
                      </SelectItem>
                      <SelectItem value="over-one" className="text-white hover:bg-white/[0.06] rounded-lg">
                        1+ acre
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              </>)}
              {showStep(4) && (<>
              {/* ============================================================= */}
              {/* ADDITIONAL DETAILS */}
              {/* ============================================================= */}
              
              <div className="space-y-5">
                <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                  Anything else we should know?
                </h3>
                <div>
                  <Label htmlFor="comments" className="text-white/70 font-medium text-sm">Project Details & Special Requests</Label>
                  <Textarea
                    id="comments"
                    value={formData.comments}
                    onChange={(e) => handleChange('comments', e.target.value)}
                    className="mt-2 bg-white/[0.04] border-white/[0.08] text-white min-h-[120px] rounded-xl focus:border-emerald-500/50 transition-all duration-200 placeholder:text-white/30"
                    placeholder="Describe your project goals, any specific concerns, or questions for our team..."
                  />
                </div>
                <div>
                  <Label htmlFor="heardFrom" className="text-white/70 font-medium text-sm">How did you hear about us? <span className="text-white/40 font-normal">(optional)</span></Label>
                  <select
                    id="heardFrom"
                    value={formData.heardFrom}
                    onChange={(e) => handleChange('heardFrom', e.target.value)}
                    className="mt-2 w-full min-h-[44px] rounded-xl bg-[#0b1f1a] border border-white/[0.08] text-white px-3 py-2 focus:border-emerald-500/50 focus:outline-none transition-all duration-200"
                  >
                    <option value="">Select one…</option>
                    {HEARD_FROM_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <h3 className="text-emerald-400 font-semibold text-base border-b border-white/[0.06] pb-3">
                  Property Photos <span className="text-white/40 font-normal text-sm">{isDesktop ? `(optional but recommended) ${propertyPhotos.length}/6` : '(optional)'}</span>
                </h3>
                <input ref={photoInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handlePhotoSelect} />
                <Button type="button" variant="outline" onClick={() => photoInputRef.current?.click()} className="bg-transparent border-white/20 text-white hover:bg-white/5 rounded-xl px-6 md:border-dashed md:border-emerald-500/40 md:w-36 md:h-28 md:flex md:flex-col md:items-center md:justify-center">
                  <span className="md:hidden">Add Photos</span><span className="hidden md:block text-2xl leading-none mb-1">+</span><span className="hidden md:block">Add Photo</span>
                </Button>
                <div className="hidden md:block bg-emerald-500/[0.06] border border-green-400/20 rounded-2xl p-4 text-sm text-white/60">
                  Photos help us see your property clearly and prepare a more accurate estimate. Add up to 6 photos of the areas that need work.
                </div>
                {propertyPhotos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                    {propertyPhotos.map((photo, idx) => (
                      <div key={photo.previewUrl} className="relative">
                        <img src={photo.previewUrl} alt={photo.file.name} className="w-full h-24 object-cover rounded-xl border border-white/10" />
                        <button type="button" aria-label={`Remove ${photo.file.name}`} onClick={() => removePhoto(idx)} className="absolute top-0 right-0 flex h-11 w-11 items-start justify-end p-1 text-white"><span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-sm leading-none">×</span></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Evaluation Notice */}
              <div className="bg-emerald-500/[0.06] border border-green-400/20 rounded-2xl p-5">

                <p className="text-white/60 text-sm leading-relaxed">
                  <span className="text-emerald-400 font-semibold">What happens next?</span> Our team will review your property details and prepare a professional estimate. We'll reach out within 24-48 hours with pricing tailored to your needs.
                </p>
              </div>

              <StandardizedButton
                type="submit"
                disabled={loading}
                label={loading ? "Submitting..." : isDesktop ? "Get My Estimate" : "Submit Request"}
                className="w-full bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-semibold py-4 px-8 rounded-2xl shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/30 transition-all duration-300 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed text-lg border-0"
                loading={loading}
              />
              
              <p className="text-center text-white/40 text-xs">
                Your information is secure and will only be used to prepare your estimate.
              </p>
              </>)}
              <div className="flex md:hidden items-center justify-between pt-2">
                <Button type="button" variant="outline" disabled={step === 1} onClick={goBack} className="bg-transparent border-white/20 text-white hover:bg-white/5 disabled:opacity-40 rounded-xl px-6">Back</Button>
                <span className="text-white/50 text-sm">Step {step} of 4</span>
                {step < 4 ? (
                  <Button type="button" onClick={goNext} className="bg-emerald-500 hover:bg-emerald-600 text-black font-semibold rounded-xl px-6">Next</Button>
                ) : <span className="w-[76px]" />}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </LayoutWrapper>
  );
}
