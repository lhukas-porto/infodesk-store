// Endpoint Serverless Administrativo: Listagem e Gestão Segura de Clientes (LGPD + RLS)
import { createClient } from '@supabase/supabase-js'
import { verifyAdminToken } from './auth.js'

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://wcddxzbjttfxrercadlb.supabase.co'
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')

  if (req.method === 'OPTIONS') {
    res.statusCode = 200
    res.end()
    return
  }

  const authHeader = req.headers?.authorization || ''
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  const verified = verifyAdminToken(token)

  if (!verified && process.env.NODE_ENV === 'production') {
    res.statusCode = 401
    res.end(JSON.stringify({ success: false, error: 'Acesso administrativo não autorizado.' }))
    return
  }

  const supabase = getSupabaseAdmin()
  if (!supabase) {
    res.statusCode = 503
    res.end(JSON.stringify({ success: false, error: 'SUPABASE_SERVICE_ROLE_KEY não configurada no servidor.' }))
    return
  }

  try {
    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .order('created_at', { ascending: false })

      if (error) {
        res.statusCode = 500
        res.end(JSON.stringify({ success: false, error: error.message }))
        return
      }

      res.statusCode = 200
      res.end(JSON.stringify({ success: true, customers: data || [] }))
      return
    }

    res.statusCode = 405
    res.end(JSON.stringify({ success: false, error: 'Método não permitido.' }))
  } catch (err) {
    res.statusCode = 500
    res.end(JSON.stringify({ success: false, error: err.message }))
  }
}
