import React from 'react';
import { MessageCircle, ArrowLeft, Mail, Phone } from 'lucide-react';
import AppLayout from '@/components/AppLayout';
import AnimatedBackground from '@/components/AnimatedBackground';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useNavigate, useLocation } from 'react-router-dom';
import { navigateBackContextAware } from '@/utils/navigationHelpers';

// Support page. Job questions go through in-app job messaging so the
// assigned landscaper and GreenScape Lux admin see the same thread.
// General questions go to the monitored info inbox. No simulated chat.
export default function Chat() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <AppLayout>
      <AnimatedBackground />
      <div className="relative z-10 min-h-screen bg-gradient-to-br from-black via-[#020b06] to-black p-4 lg:p-8 text-white">
        <div className="max-w-2xl mx-auto">
          <Button variant="ghost" onClick={() => navigateBackContextAware(navigate, location.pathname)} className="text-green-400 hover:text-green-300 mb-6">
            <ArrowLeft className="w-4 h-4 mr-2" /> Back
          </Button>
          <Card className="bg-black/60 backdrop-blur border border-green-500/25 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <MessageCircle className="w-6 h-6 text-green-400" />
              <h1 className="text-2xl font-semibold text-green-300">Message GreenScape Lux</h1>
            </div>
            <p className="text-sm text-gray-300">
              For a booked job, open that job in your dashboard and use Message.
              Your landscaper and our team see the same thread, with photos.
            </p>
            <Button onClick={() => navigate('/client-dashboard')} className="bg-green-600 hover:bg-green-500">
              Go to my jobs
            </Button>
            <p className="text-sm text-gray-300 flex items-center gap-2">
              <Mail className="w-4 h-4 text-green-400" />
              General questions: <a className="text-green-300 underline" href="mailto:info@greenscapelux.com">info@greenscapelux.com</a>
            </p>
            <p className="text-sm text-gray-300 flex items-center gap-2">
              <Phone className="w-4 h-4 text-green-400" />
              Call or text: <a className="text-green-300 underline" href="tel:+19807463836">(980) 746-3836</a>
            </p>
            <p className="text-xs text-gray-500">Hours Mon-Fri 8am-6pm, Sat 8am-4pm. We reply during business hours.</p>
          </Card>
        </div>
      </div>
    </AppLayout>
  );
}
