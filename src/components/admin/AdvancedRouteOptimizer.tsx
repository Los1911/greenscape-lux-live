import React, { useState, useEffect } from 'react';
import { MapPin, Clock, TrendingDown, Navigation, RefreshCw, Check, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { analyzeAndOptimizeRoute, hasValidCoordinates, RoutePoint, RouteAnalysis } from '@/utils/advancedRouteOptimization';

interface AdvancedRouteOptimizerProps {
  landscaperId: string;
  selectedDate: string;
  onRouteUpdated?: () => void;
}

// Raw job row as fetched. Coordinates stay nullable end to end: a job
// without coordinates is shown as "needs coordinates" and is EXCLUDED
// from optimization. There is no 0,0 fallback (Dec 26, 2026 guard).
interface JobRow {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  duration: number;
  sequence_order?: number;
}

export const AdvancedRouteOptimizer: React.FC<AdvancedRouteOptimizerProps> = ({
  landscaperId, selectedDate, onRouteUpdated
}) => {
  const { user, loading: authLoading } = useAuth();
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [analysis, setAnalysis] = useState<RouteAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchJobs = async () => {
    if (!landscaperId || !selectedDate) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error } = await supabase
        .from('jobs')
        .select('id, service_name, service_address, location_lat, location_lng, sequence_order')

        .eq('landscaper_id', landscaperId)
        .gte('scheduled_date', selectedDate)
        .lt('scheduled_date', new Date(new Date(selectedDate).getTime() + 86400000).toISOString())
        .order('sequence_order', { ascending: true });

      if (error) throw error;
      const rows: JobRow[] = (data || []).map((job, idx) => {
        const lat = job.location_lat == null ? null : Number(job.location_lat);
        const lng = job.location_lng == null ? null : Number(job.location_lng);
        return {
          id: job.id,
          latitude: lat != null && Number.isFinite(lat) ? lat : null,
          longitude: lng != null && Number.isFinite(lng) ? lng : null,
          address: job.service_address || '',
          name: job.service_name || 'Unnamed Job',
          duration: job.estimated_duration || 60,
          sequence_order: job.sequence_order || idx
        };
      });
      setJobs(rows);
      setAnalysis(null);
    } catch (err) {
      console.error('Error fetching jobs:', err);
      setError('Failed to load jobs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && user && landscaperId && selectedDate) {
      fetchJobs();
    }
  }, [authLoading, user, landscaperId, selectedDate]);

  // Jobs split by coordinate readiness. Only routable jobs may be
  // optimized or have a new sequence written back.
  const routablePoints: RoutePoint[] = jobs
    .filter((j) => hasValidCoordinates({ latitude: j.latitude, longitude: j.longitude }))
    .map((j) => ({
      id: j.id,
      latitude: j.latitude as number,
      longitude: j.longitude as number,
      address: j.address,
      name: j.name,
      duration: j.duration,
      sequence_order: j.sequence_order
    }));
  const needsCoords = jobs.filter(
    (j) => !hasValidCoordinates({ latitude: j.latitude, longitude: j.longitude })
  );

  const analyzeRoute = () => {
    if (routablePoints.length < 2) return;
    try {
      setError(null);
      const result = analyzeAndOptimizeRoute(routablePoints);
      setAnalysis(result);
    } catch (err: any) {
      console.error('Route optimization refused:', err);
      setAnalysis(null);
      setError(err?.message || 'Route optimization refused.');
    }
  };

  const applyOptimization = async () => {
    if (!analysis) return;
    setUpdating(true);
    try {
      for (const [index, job] of analysis.optimizedRoute.entries()) {
        await supabase.from('jobs').update({ sequence_order: index + 1 }).eq('id', job.id);
      }
      await fetchJobs();
      setAnalysis(null);
      onRouteUpdated?.();
    } catch (err) {
      console.error('Error updating route:', err);
    } finally {
      setUpdating(false);
    }
  };

  if (authLoading) {
    return (
      <Card className="p-6">
        <div className="flex items-center justify-center">
          <RefreshCw className="h-6 w-6 animate-spin text-blue-500" />
          <span className="ml-2">Loading...</span>
        </div>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-6">
        <div className="flex flex-col items-center text-center">
          <AlertCircle className="h-10 w-10 text-red-500 mb-3" />
          <p className="text-red-500 mb-3">{error}</p>
          <Button onClick={fetchJobs}>Retry</Button>
        </div>
      </Card>
    );
  }

  if (loading) {
    return <Card className="p-6"><div className="text-center">Loading jobs...</div></Card>;
  }

  if (jobs.length === 0) {
    return (
      <Card className="p-6">
        <div className="text-center text-gray-500">
          <MapPin className="w-12 h-12 mx-auto mb-2 opacity-50" />
          <p>No scheduled jobs for this date</p>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-xl font-bold flex items-center">
          <Navigation className="w-6 h-6 mr-2 text-blue-600" />Route Optimizer
        </h3>
        <Button onClick={analyzeRoute} disabled={routablePoints.length < 2}>
          <RefreshCw className="w-4 h-4 mr-2" />Analyze Route
        </Button>
      </div>

      {routablePoints.length < 2 && (
        <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          Route optimization needs at least 2 jobs with coordinates before it can run.
          Right now {routablePoints.length} of {jobs.length} job(s) for this day have coordinates,
          so there is nothing safe to optimize yet. Jobs without coordinates are never
          guessed or placed at 0,0 — they are listed below and left out until they are geocoded.
        </div>
      )}

      {needsCoords.length > 0 && (
        <div className="mb-6">
          <h4 className="text-sm font-semibold text-gray-700 mb-2 flex items-center">
            <AlertCircle className="w-4 h-4 mr-2 text-amber-500" />
            Needs coordinates — excluded from optimization ({needsCoords.length})
          </h4>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {needsCoords.map((j) => (
              <li key={j.id} className="flex items-start gap-2 px-3 py-2 text-sm">
                <MapPin className="w-4 h-4 mt-0.5 text-gray-400 shrink-0" />
                <span>
                  <span className="font-medium text-gray-800">{j.name}</span>
                  {j.address ? <span className="text-gray-500"> — {j.address}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {analysis && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
            <Card className="p-4 bg-blue-50 border-blue-200">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-gray-600">Distance Saved</p>
                  <p className="text-2xl font-bold text-blue-600">{analysis.distanceSaved.toFixed(1)} mi</p>
                </div>
                <TrendingDown className="w-8 h-8 text-blue-600" />
              </div>
            </Card>
            <Card className="p-4 bg-green-50 border-green-200">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-gray-600">Time Saved</p>
                  <p className="text-2xl font-bold text-green-600">{Math.round(analysis.timeSaved)} min</p>
                </div>
                <Clock className="w-8 h-8 text-green-600" />
              </div>
            </Card>
            <Card className="p-4 bg-purple-50 border-purple-200">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-gray-600">Efficiency</p>
                  <p className="text-2xl font-bold text-purple-600">{analysis.savings.toFixed(1)}%</p>
                </div>
                <TrendingDown className="w-8 h-8 text-purple-600" />
              </div>
            </Card>
            <Card className="p-4 bg-orange-50 border-orange-200">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-gray-600">Total Distance</p>
                  <p className="text-2xl font-bold text-orange-600">{analysis.optimizedDistance.toFixed(1)} mi</p>
                </div>
                <MapPin className="w-8 h-8 text-orange-600" />
              </div>
            </Card>
          </div>

          <Button onClick={applyOptimization} disabled={updating} className="w-full bg-green-600 hover:bg-green-700">
            {updating ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Applying...</> : <><Check className="w-4 h-4 mr-2" />Apply Optimized Route</>}
          </Button>
        </>
      )}
    </Card>
  );
};