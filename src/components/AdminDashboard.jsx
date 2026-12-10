import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  X, Package, DollarSign, ShoppingCart, BarChart3, Plus, ArrowLeft,
  Pencil, Trash2, Camera, LogOut, TrendingUp, AlertTriangle, Search,
  Shield, KeyRound, User, Users, Lock, CheckCircle2, AlertCircle, Image as ImageIcon,
  Layers, Sliders, Eye, EyeOff, RefreshCw, Printer, Sparkles, Truck, Loader2,
  MessageCircle, Send, Building2, Upload, Globe, MapPin, Phone, Mail, Briefcase, CreditCard,
  Check, Bell, Download, FileSpreadsheet, Star, Flame, ShoppingBag, Store
} from 'lucide-react'
import { useStore } from '../context/StoreContext'
import { supabase, isSupabaseConfigured } from '../services/supabaseClient'
import { generateValidEan13 } from '../services/barcodeService'
import {
  roundCommercialPrice,
  calcCommercialSellPrice,
  calcCommercialOriginalPrice
} from '../services/pricingService'
import { formatCep, consultarCep } from '../services/correiosService'
import ShippingLabelModal from './ShippingLabelModal'
import BatchShippingLabelModal from './BatchShippingLabelModal'
import SetupWizardModal from './SetupWizardModal'
import BarcodeLabel from './BarcodeLabel'
import AdminCustomersSection from './admin/AdminCustomersSection'
import AdminPaymentsSection from './admin/AdminPaymentsSection'
import AdminMarketingSection from './admin/AdminMarketingSection'
import AdminMercadoLivreSection from './admin/AdminMercadoLivreSection'
import AdminSectionHeader from './admin/AdminSectionHeader'
import { slugify } from '../services/seoManager'
import {
  exportProductsToCsv,
  downloadCsvTemplate,
  parseProductsCsv
} from '../services/csvProductService'
import { compressImageToWebP } from '../services/imageOptimizer'
import {
  createWhatsAppLink,
  buildPaymentReminderMessage,
  buildShippingNotificationMessage,
  buildDeliveredNotificationMessage
} from '../services/whatsappService'
import {
  formatCnpj,
  formatPhone as formatCompanyPhone,
  formatCep as formatCompanyCep,
  isValidCnpj,
  isValidEmail,
  isValidUrl,
  getCompanyPublicName,
  applyBrandThemeColor
} from '../services/companyService'

// Paletas de cores premium para customização White-Label instantânea da vitrine
const PRESET_BRAND_COLORS = [
  { name: 'Verde Tech (Padrão)', hex: '#84CC16', border: '#65A30D' },
  { name: 'Azul Elétrico', hex: '#0284C7', border: '#0369A1' },
  { name: 'Indigo Cyber', hex: '#6366F1', border: '#4F46E5' },
  { name: 'Roxo Neon', hex: '#8B5CF6', border: '#7C3AED' },
  { name: 'Esmeralda', hex: '#10B981', border: '#059669' },
  { name: 'Laranja Sunset', hex: '#F97316', border: '#EA580C' },
  { name: 'Vermelho Carmim', hex: '#E11D48', border: '#BE123C' },
  { name: 'Âmbar Dourado', hex: '#D97706', border: '#B45309' }
]

// Síntese de áudio nativa via Web Audio API para alerta sonoro de venda
function playSaleSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime

    const osc1 = ctx.createOscillator()
    const osc2 = ctx.createOscillator()
    const gain = ctx.createGain()

    osc1.type = 'triangle'
    osc2.type = 'sine'

    osc1.frequency.setValueAtTime(587.33, now) // D5
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.12) // A5

    osc2.frequency.setValueAtTime(880, now) // A5
    osc2.frequency.exponentialRampToValueAtTime(1174.66, now + 0.12) // D6

    gain.gain.setValueAtTime(0.25, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45)

    osc1.connect(gain)
    osc2.connect(gain)
    gain.connect(ctx.destination)

    osc1.start(now)
    osc2.start(now)
    osc1.stop(now + 0.45)
    osc2.stop(now + 0.45)
  } catch {
    // Silencioso se navegador restringir autoplay
  }
}

export default function AdminDashboard() {
  const {
    showAdminDashboard, setShowAdminDashboard,
    products, orders, customers = [], logoutAdmin,
    addProduct, updateProduct, deleteProduct,
    updateOrderStatus, deleteOrder, loadAdminOrders, loadAdminCustomers, showScanner, setShowScanner, showToast,
    adminSession, adminConfig, changeAdminPassword,
    globalTaxRate, updateGlobalTaxRate,
    openTrackingModal,
    companyData, updateCompanyData
  } = useStore()

  const [tab, setTabState] = useState(() => {
    try {
      return localStorage.getItem('infodesk_admin_active_tab') || 'overview'
    } catch {
      return 'overview'
    }
  })

  const [productViewMode, setProductViewMode] = useState('list') // 'list' | 'add'

  const setTab = useCallback((newTab) => {
    if (newTab === 'add') {
      setTabState('products')
      setProductViewMode('add')
      try {
        localStorage.setItem('infodesk_admin_active_tab', 'products')
      } catch {}
      return
    }
    if (newTab === 'products') {
      setProductViewMode('list')
    }
    setTabState(newTab)
    try {
      localStorage.setItem('infodesk_admin_active_tab', newTab)
    } catch {}
  }, [])
  const [editingProduct, setEditingProduct] = useState(null)
  const [labelProduct, setLabelProduct] = useState(null)
  const [labelOrderToPrint, setLabelOrderToPrint] = useState(null)
  const [productToDelete, setProductToDelete] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [orderToEditTracking, setOrderToEditTracking] = useState(null)
  const [trackingCodeInput, setTrackingCodeInput] = useState('')
  const [productSearch, setProductSearch] = useState('')

  // Filtros avançados na gestão de pedidos
  const [orderStatusFilter, setOrderStatusFilter] = useState('all')
  const [orderSearch, setOrderSearch] = useState('')

  // Modal inteligente de busca de fotos na Web / Google
  const [showImageSearchModal, setShowImageSearchModal] = useState(false)
  const [imageSearchTarget, setImageSearchTarget] = useState(null) // 'new' | 'edit'
  const [imageSearchQuery, setImageSearchQuery] = useState('')
  const [imageSearchResults, setImageSearchResults] = useState([])
  const [isSearchingImages, setIsSearchingImages] = useState(false)

  // Impressão de Etiquetas dos Correios em Lote
  const [selectedOrderIds, setSelectedOrderIds] = useState([])
  const [batchOrdersToPrint, setBatchOrdersToPrint] = useState([])

  // Assistente de Configuração Rápida (Setup Wizard)
  const [showSetupWizard, setShowSetupWizard] = useState(false)

  // Importação e Exportação de Produtos via Planilha CSV / Excel
  const [isImportingCsv, setIsImportingCsv] = useState(false)
  const csvFileInputRef = useRef(null)

  const handleExportCsv = () => {
    try {
      exportProductsToCsv(products)
      showToast(`Catálogo com ${products.length} produtos exportado para CSV com sucesso! 📤`)
    } catch (err) {
      showToast(err.message || 'Erro ao exportar CSV.', 'error')
    }
  }

  const handleDownloadCsvTemplate = () => {
    try {
      downloadCsvTemplate()
      showToast('Planilha modelo baixada! Preencha e importe no botão Importar CSV. 📄')
    } catch (err) {
      showToast('Erro ao baixar modelo.', 'error')
    }
  }

  const handleImportCsv = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setIsImportingCsv(true)
    try {
      const text = await file.text()
      const { products: parsedItems, total } = parseProductsCsv(text)
      if (total === 0) {
        showToast('Nenhum produto válido encontrado no arquivo.', 'error')
        return
      }

      let countNew = 0
      let countUpdated = 0

      for (const item of parsedItems) {
        const existing = (item.id && products.find(p => String(p.id) === String(item.id))) ||
                         (item.ean && products.find(p => p.ean && p.ean === item.ean))

        if (existing) {
          await updateProduct(existing.id, item)
          countUpdated++
        } else {
          await addProduct(item)
          countNew++
        }
      }

      showToast(`Importação concluída com sucesso! ${countNew} novos cadastrados, ${countUpdated} atualizados. 📦🎉`)
    } catch (err) {
      showToast(err.message || 'Falha ao processar arquivo CSV.', 'error')
    } finally {
      setIsImportingCsv(false)
      if (e.target) e.target.value = ''
    }
  }

  const toggleSelectAllOrders = (visibleOrders) => {
    if (selectedOrderIds.length === visibleOrders.length && visibleOrders.length > 0) {
      setSelectedOrderIds([])
    } else {
      setSelectedOrderIds(visibleOrders.map(o => o.id))
    }
  }

  const toggleOrderSelection = (orderId) => {
    setSelectedOrderIds(prev =>
      prev.includes(orderId) ? prev.filter(id => id !== orderId) : [...prev, orderId]
    )
  }

  const handlePrintBatchLabels = () => {
    const selected = orders.filter(o => selectedOrderIds.includes(o.id))
    if (selected.length === 0) {
      showToast('Selecione pelo menos um pedido para imprimir.', 'error')
      return
    }
    setBatchOrdersToPrint(selected)
  }

  // Edição rápida de preço e estoque na tabela de produtos
  const [quickEdits, setQuickEdits] = useState({}) // { [id]: { price, stock, saved: boolean } }

  // Supabase Realtime: Notificação sonora e atualização instantânea de vendas
  useEffect(() => {
    if (!showAdminDashboard) return
    if (loadAdminOrders) {
      loadAdminOrders()
    }
    if (loadAdminCustomers) {
      loadAdminCustomers()
    }

    if (!isSupabaseConfigured || !supabase) return

    const channel = supabase
      .channel('admin-dashboard-realtime-orders')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders' },
        (payload) => {
          if (payload?.new) {
            playSaleSound()
            const totalFmt = Number(payload.new.total || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
            showToast(`🔔 Nova Venda! Pedido #${payload.new.id} de ${totalFmt}! 🎉`, 'success')
            if (loadAdminOrders) loadAdminOrders()
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders' },
        (payload) => {
          if (payload?.new) {
            if (payload.new.status === 'Pago') {
              playSaleSound()
              showToast(`💰 Pagamento Confirmado! Pedido #${payload.new.id} aprovado com sucesso!`, 'success')
            }
            if (loadAdminOrders) loadAdminOrders()
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [showAdminDashboard, loadAdminOrders, showToast])

  const handleQuickPriceChange = (productId, val) => {
    setQuickEdits(prev => ({
      ...prev,
      [productId]: { ...(prev[productId] || {}), price: val }
    }))
  }

  const handleQuickPriceSave = (product) => {
    const editVal = quickEdits[product.id]?.price
    if (editVal === undefined || editVal === '') return
    const num = parseFloat(String(editVal).replace(',', '.'))
    if (!isNaN(num) && num >= 0 && num !== product.price) {
      updateProduct(product.id, { price: num })
      setQuickEdits(prev => ({
        ...prev,
        [product.id]: { ...(prev[product.id] || {}), saved: true }
      }))
      setTimeout(() => {
        setQuickEdits(prev => ({
          ...prev,
          [product.id]: { ...(prev[product.id] || {}), saved: false }
        }))
      }, 1500)
      showToast(`Preço de "${product.name}" atualizado para R$ ${num.toFixed(2).replace('.', ',')}! ✅`)
    }
  }

  const handleQuickStockChange = (productId, val) => {
    setQuickEdits(prev => ({
      ...prev,
      [productId]: { ...(prev[productId] || {}), stock: val }
    }))
  }

  const handleQuickStockSave = (product) => {
    const editVal = quickEdits[product.id]?.stock
    if (editVal === undefined || editVal === '') return
    const num = parseInt(editVal, 10)
    if (!isNaN(num) && num >= 0 && num !== product.stock) {
      updateProduct(product.id, { stock: num })
      setQuickEdits(prev => ({
        ...prev,
        [product.id]: { ...(prev[product.id] || {}), saved: true }
      }))
      setTimeout(() => {
        setQuickEdits(prev => ({
          ...prev,
          [product.id]: { ...(prev[product.id] || {}), saved: false }
        }))
      }, 1500)
      showToast(`Estoque de "${product.name}" atualizado para ${num} un.! ✅`)
    }
  }

  // Global tax input state
  const [taxInput, setTaxInput] = useState(globalTaxRate ?? 10)

  // Sincroniza o input com o valor global do store
  useEffect(() => {
    setTaxInput(globalTaxRate ?? 10)
  }, [globalTaxRate])

  // New product form state
  const [newProduct, setNewProduct] = useState({
    name: '',
    brand: '',
    category: 'Hardware',
    costPrice: '',
    taxRate: globalTaxRate ?? 10,
    marginRate: 30,
    price: '',
    originalPrice: '',
    stock: '',
    ean: '',
    featured: false,
    description: '',
    images: [''],
    specs: [{ label: '', value: '' }],
    slug: '',
    seo_title: '',
    seo_description: '',
    image_alt: '',
    primary_keyword: '',
    mpn: '',
    partNumber: '',
    model: '',
    ncm: '',
    weight: '',
    dimensions: '',
    google_category: '',
    is_anchor: false,
    weekly_offer: false,
    merchant_include: true,
  })

  // Password change form state
  const [passForm, setPassForm] = useState({ current: '', newPass: '', confirm: '' })
  const [passError, setPassError] = useState('')
  const [passSuccess, setPassSuccess] = useState('')

  // Correios Multiempresa Settings State (com persistência híbrida: localStorage + Backend File)
  const [correiosForm, setCorreiosForm] = useState(() => {
    try {
      const saved = localStorage.getItem('infodesk_correios_config')
      if (saved) {
        const parsed = JSON.parse(saved)
        return {
          storeId: parsed.storeId || 'default',
          enabled: parsed.enabled !== undefined ? parsed.enabled : true,
          usuario: parsed.usuario || '',
          codigoAcesso: parsed.codigoAcesso || '',
          contrato: parsed.contrato || '',
          dr: parsed.dr || '10',
          cepOrigem: parsed.cepOrigem || '70673-631',
          pacEnabled: parsed.pacEnabled !== undefined ? parsed.pacEnabled : true,
          sedexEnabled: parsed.sedexEnabled !== undefined ? parsed.sedexEnabled : true,
          hasCodigoAcesso: Boolean(parsed.hasCodigoAcesso || parsed.codigoAcesso)
        }
      }
    } catch (e) {
      console.warn('Erro ao carregar configurações dos Correios do localStorage:', e)
    }
    return {
      storeId: 'default',
      enabled: true,
      usuario: '',
      codigoAcesso: '',
      contrato: '',
      dr: '10',
      cepOrigem: '70673-631',
      pacEnabled: true,
      sedexEnabled: true,
      hasCodigoAcesso: false,
    }
  })
  const [showCodigoAcesso, setShowCodigoAcesso] = useState(false)
  const [isSavingCorreios, setIsSavingCorreios] = useState(false)
  const [isTestingCorreios, setIsTestingCorreios] = useState(false)
  const [testResults, setTestResults] = useState(null)

  // === Estado da Aba "Dados da Empresa" ===
  const [companyForm, setCompanyForm] = useState(companyData || {})
  const [isSavingCompany, setIsSavingCompany] = useState(false)
  const [logoPreview, setLogoPreview] = useState(companyData?.logo || '')
  const [logoError, setLogoError] = useState('')
  const [isSearchingCompanyCep, setIsSearchingCompanyCep] = useState(false)

  useEffect(() => {
    if (companyData) {
      setCompanyForm(companyData)
      setLogoPreview(companyData.logo || '')
    }
  }, [companyData])

  const handleCompanyLogoUpload = (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    setLogoError('')

    const validTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!validTypes.includes(file.type)) {
      setLogoError('Formato inválido. Selecione um arquivo PNG, JPG, JPEG ou WEBP.')
      showToast('Formato inválido. Use PNG, JPG ou WEBP.', 'error')
      return
    }

    const maxSize = 2 * 1024 * 1024 // 2 MB
    if (file.size > maxSize) {
      setLogoError(`Arquivo excede 2 MB (${(file.size / (1024 * 1024)).toFixed(2)} MB).`)
      showToast('O arquivo excede o limite de 2 MB.', 'error')
      return
    }

    const reader = new FileReader()
    reader.onload = (event) => {
      const base64 = event.target?.result
      if (base64) {
        setLogoPreview(base64)
        setCompanyForm(prev => ({ ...prev, logo: base64 }))
        showToast('Nova logo carregada com sucesso! Clique em Salvar para aplicar.')
      }
    }
    reader.onerror = () => {
      setLogoError('Erro ao ler a imagem. A logo anterior foi preservada.')
      showToast('Falha no upload. A logo anterior foi mantida.', 'error')
    }
    reader.readAsDataURL(file)
  }

  const handleRemoveCompanyLogo = () => {
    setLogoPreview('')
    setCompanyForm(prev => ({ ...prev, logo: '' }))
    setLogoError('')
    showToast('Logo removida. A loja passará a exibir o Nome Fantasia em texto.')
  }

  const handleCompanyCepChange = async (val) => {
    const formatted = formatCompanyCep(val)
    setCompanyForm(prev => ({ ...prev, cep: formatted }))

    const clean = formatted.replace(/\D/g, '')
    if (clean.length === 8) {
      setIsSearchingCompanyCep(true)
      try {
        const data = await consultarCep(clean)
        if (data && !data.erro) {
          setCompanyForm(prev => ({
            ...prev,
            endereco: data.logradouro || prev.endereco,
            bairro: data.bairro || prev.bairro,
            cidade: data.localidade || prev.cidade,
            estado: data.uf || prev.estado
          }))
          showToast(`Endereço localizado: ${data.localidade} - ${data.uf} 📍`)
        }
      } catch {
        // Silencioso se der erro na busca
      } finally {
        setIsSearchingCompanyCep(false)
      }
    }
  }

  const handleSaveCompany = async (e) => {
    e?.preventDefault()

    if (!companyForm.razaoSocial?.trim()) {
      showToast('Por favor, informe a Razão Social da empresa.', 'error')
      return
    }
    if (!companyForm.nomeFantasia?.trim()) {
      showToast('Por favor, informe o Nome Fantasia da empresa.', 'error')
      return
    }
    if (companyForm.cnpj && !isValidCnpj(companyForm.cnpj)) {
      showToast('O CNPJ informado possui dígitos inválidos. Verifique.', 'error')
      return
    }
    if (companyForm.emailPrincipal && !isValidEmail(companyForm.emailPrincipal)) {
      showToast('E-mail institucional/contato inválido.', 'error')
      return
    }

    setIsSavingCompany(true)
    try {
      const res = await updateCompanyData(companyForm)
      if (res.success) {
        showToast('Dados da empresa salvos e atualizados na loja com sucesso! 🏢✅')
      } else {
        showToast(res.error || 'Erro ao salvar dados da empresa.', 'error')
      }
    } catch {
      showToast('Erro de conexão ao salvar dados da empresa.', 'error')
    } finally {
      setIsSavingCompany(false)
    }
  }

  // Carrega configurações persistidas dos Correios do backend (com cache-busting)
  const syncCorreiosFromBackend = useCallback((storeIdToFetch = 'default') => {
    fetch(`/api/shipping/config?storeId=${encodeURIComponent(storeIdToFetch)}&_t=${Date.now()}`, {
      headers: { 'Cache-Control': 'no-cache' }
    })
      .then(r => r.json())
      .then(data => {
        if (data.success) {
          setCorreiosForm(prev => {
            const updated = {
              ...prev,
              storeId: data.storeId || storeIdToFetch,
              enabled: data.enabled !== undefined ? data.enabled : prev.enabled,
              usuario: data.usuario || prev.usuario || '',
              codigoAcesso: (data.codigoAcesso !== undefined && data.codigoAcesso !== '') ? data.codigoAcesso : (data.maskedCodigoAcesso || prev.codigoAcesso || ''),
              contrato: data.contrato || prev.contrato || '',
              dr: data.dr || prev.dr || '10',
              cepOrigem: data.cepOrigem ? formatCep(data.cepOrigem) : prev.cepOrigem || '70673-631',
              pacEnabled: data.pacEnabled !== undefined ? data.pacEnabled : prev.pacEnabled,
              sedexEnabled: data.sedexEnabled !== undefined ? data.sedexEnabled : prev.sedexEnabled,
              hasCodigoAcesso: data.hasCodigoAcesso ?? Boolean(prev.hasCodigoAcesso || prev.codigoAcesso)
            }
            try {
              localStorage.setItem('infodesk_correios_config', JSON.stringify(updated))
            } catch (e) {
              console.warn('Erro ao salvar no localStorage:', e)
            }
            return updated
          })
        }
      })
      .catch(err => console.warn('Erro ao carregar configurações dos Correios do backend:', err))
  }, [])

  // Sincroniza apenas quando o usuário selecionar a aba de frete
  useEffect(() => {
    if (tab === 'shipping') {
      syncCorreiosFromBackend(correiosForm.storeId || 'default')
    }
  }, [tab, correiosForm.storeId, syncCorreiosFromBackend])

  // Suporte global para sair/fechar pelo ESC (fecha modais aninhados primeiro)
  useEffect(() => {
    if (!showAdminDashboard) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (showScanner) {
          setShowScanner(false)
        } else if (orderToEditTracking) {
          setOrderToEditTracking(null)
        } else if (productToDelete) {
          setProductToDelete(null)
        } else if (labelOrderToPrint) {
          setLabelOrderToPrint(null)
        } else if (labelProduct) {
          setLabelProduct(null)
        } else if (editingProduct) {
          setEditingProduct(null)
        } else {
          setShowAdminDashboard(false)
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showAdminDashboard, showScanner, setShowScanner, orderToEditTracking, productToDelete, labelOrderToPrint, labelProduct, editingProduct, setShowAdminDashboard])

  // Stats e filtros memoizados no topo incondicional (Rules of Hooks)
  const totalRevenue = useMemo(() => orders.reduce((sum, o) => sum + (o.total || 0), 0), [orders])
  const totalOrders = orders.length
  const totalProducts = products.length
  const lowStock = useMemo(() => products.filter(p => (parseInt(p.stock) || 0) <= 5).length, [products])

  const existingBrands = useMemo(() => {
    return Array.from(
      new Set([
        'ASUS', 'Logitech', 'Corsair', 'Kingston', 'Samsung', 'Dell', 'Intel', 'AMD',
        'Razer', 'HyperX', 'NVIDIA', 'Western Digital', 'Seagate', 'TP-Link', 'LG',
        'Acer', 'Lenovo', 'Redragon', 'Crucial', 'Gigabyte', 'MSI',
        ...products.map(p => p.brand).filter(Boolean)
      ])
    ).sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }))
  }, [products])

  const filteredAdminProducts = useMemo(() => {
    if (!productSearch.trim()) return products
    const q = productSearch.toLowerCase().trim()
    return products.filter(p => {
      return (p.name || '').toLowerCase().includes(q) ||
             (p.brand || '').toLowerCase().includes(q) ||
             (p.category || '').toLowerCase().includes(q) ||
             (p.ean && p.ean.includes(q))
    })
  }, [products, productSearch])

  // Contadores e filtragem de pedidos para gestão e recuperação de vendas
  const pendingOrdersCount = useMemo(() => orders.filter(o => o.status === 'Pendente').length, [orders])
  const paidOrdersCount = useMemo(() => orders.filter(o => o.status === 'Pago').length, [orders])
  const processingOrdersCount = useMemo(() => orders.filter(o => o.status === 'Em Separação').length, [orders])
  const shippedOrdersCount = useMemo(() => orders.filter(o => o.status === 'Enviado').length, [orders])
  const deliveredOrdersCount = useMemo(() => orders.filter(o => o.status === 'Entregue').length, [orders])

  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      const matchStatus = orderStatusFilter === 'all' || o.status === orderStatusFilter
      if (!matchStatus) return false
      if (!orderSearch.trim()) return true
      const q = orderSearch.toLowerCase().trim()
      const idMatch = (o.id || '').toLowerCase().includes(q)
      const nameMatch = (o.cliente?.nome || o.customerName || '').toLowerCase().includes(q)
      const phoneMatch = (o.cliente?.telefone || '').replace(/\D/g, '').includes(q.replace(/\D/g, ''))
      const cityMatch = (o.cliente?.cidade || '').toLowerCase().includes(q)
      return idMatch || nameMatch || phoneMatch || cityMatch
    })
  }, [orders, orderStatusFilter, orderSearch])

  const handleSaveCorreios = async (e) => {
    e?.preventDefault()
    setIsSavingCorreios(true)
    try {
      const res = await fetch('/api/shipping/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(adminSession?.token ? { 'Authorization': `Bearer ${adminSession.token}` } : {})
        },
        body: JSON.stringify(correiosForm)
      })
      const data = await res.json()
      if (data.success) {
        showToast('Configurações dos Correios salvas com sucesso! 🚚✅')
        const updated = {
          ...correiosForm,
          usuario: data.usuario || correiosForm.usuario,
          codigoAcesso: data.codigoAcesso || correiosForm.codigoAcesso,
          contrato: data.contrato || correiosForm.contrato,
          dr: data.dr || correiosForm.dr,
          cepOrigem: data.cepOrigem ? formatCep(data.cepOrigem) : correiosForm.cepOrigem,
          pacEnabled: data.pacEnabled !== undefined ? data.pacEnabled : correiosForm.pacEnabled,
          sedexEnabled: data.sedexEnabled !== undefined ? data.sedexEnabled : correiosForm.sedexEnabled,
          hasCodigoAcesso: data.hasCodigoAcesso ?? Boolean(correiosForm.codigoAcesso)
        }
        setCorreiosForm(updated)
        try {
          localStorage.setItem('infodesk_correios_config', JSON.stringify(updated))
        } catch (e) {
          console.warn('Erro ao salvar no localStorage:', e)
        }
      } else {
        showToast(data.error || 'Erro ao salvar configurações.', 'error')
      }
    } catch {
      showToast('Erro de conexão ao salvar configurações.', 'error')
    } finally {
      setIsSavingCorreios(false)
    }
  }

  const handleTestCorreios = async () => {
    setIsTestingCorreios(true)
    setTestResults(null)
    try {
      const res = await fetch('/api/shipping/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(correiosForm)
      })
      const data = await res.json()
      setTestResults(data)
      if (data.success) {
        showToast('Conexão com os Correios validada com sucesso! 🎉')
      } else {
        showToast(data.message || 'Falha no teste de conexão com os Correios.', 'error')
      }
    } catch {
      setTestResults({
        success: false,
        message: 'Erro ao conectar no endpoint de teste dos Correios.',
        results: []
      })
      showToast('Não foi possível realizar o teste no momento.', 'error')
    } finally {
      setIsTestingCorreios(false)
    }
  }

  // --- Handlers de Busca Inteligente de Fotos na Web ---
  const handleOpenImageSearch = (targetType) => {
    setImageSearchTarget(targetType)
    const product = targetType === 'edit' ? editingProduct : newProduct
    // Prioriza o nome do produto ou marca + modelo de forma concisa e natural
    let initialQuery = ''
    if (product?.name) {
      initialQuery = product.name
    } else {
      initialQuery = [product?.brand, product?.model, product?.partNumber].filter(Boolean).join(' ')
    }

    const clean = (initialQuery || '')
      .replace(/["'()[\]{}#*]/g, ' ')
      .replace(/[,;:]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    setImageSearchQuery(clean)
    setShowImageSearchModal(true)
    setImageSearchResults([])

    if (clean) {
      handleExecuteImageSearch(clean)
    }
  }

  const handleExecuteImageSearch = async (customQuery) => {
    const q = (customQuery || imageSearchQuery || '').trim()
    if (!q) return
    setIsSearchingImages(true)
    setImageSearchResults([])
    try {
      const res = await fetch('/api/products/search-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q })
      })
      const data = await res.json()
      if (data.success && Array.isArray(data.images)) {
        setImageSearchResults(data.images)
        if (data.images.length === 0) {
          showToast('Nenhuma foto encontrada para este termo. Tente simplificar a busca.', 'error')
        }
      } else {
        showToast(data.error || 'Nenhuma foto encontrada.', 'error')
      }
    } catch (err) {
      console.error('Erro de busca de fotos:', err)
      showToast('Erro ao buscar imagens na web.', 'error')
    } finally {
      setIsSearchingImages(false)
    }
  }

  const handleApplyFoundImage = (imgUrl, asPrimary = true) => {
    if (imageSearchTarget === 'edit' && editingProduct) {
      let currentImages = Array.isArray(editingProduct.images) ? [...editingProduct.images] : []
      if (asPrimary) {
        currentImages = [imgUrl, ...currentImages.filter(i => i !== imgUrl && !i.includes('unsplash.com'))]
      } else {
        currentImages.push(imgUrl)
      }
      setEditingProduct({ ...editingProduct, images: currentImages })
      showToast('Foto do produto atualizada com sucesso! 📸✨')
    } else if (imageSearchTarget === 'new') {
      let currentImages = Array.isArray(newProduct.images) ? [...newProduct.images] : []
      if (asPrimary) {
        currentImages = [imgUrl, ...currentImages.filter(i => i !== imgUrl && !i.includes('unsplash.com'))]
      } else {
        currentImages.push(imgUrl)
      }
      setNewProduct({ ...newProduct, images: currentImages })
      showToast('Foto adicionada ao produto com sucesso! 📸✨')
    }
    setShowImageSearchModal(false)
  }

  if (!showAdminDashboard) return null

  // Auto price calculation formula: Custo * (1 + Imposto%) * (1 + Margem%) com arredondamento comercial (final 5 ou 9)
  const calcSellPrice = (cost, tax, margin) => {
    return calcCommercialSellPrice(cost, tax, margin)
  }

  // --- Handlers de Cálculo Automático em Tempo Real (Cadastrar) ---
  const handleNewCostChange = (val) => {
    const calculated = calcSellPrice(val, newProduct.taxRate, newProduct.marginRate)
    const calculatedOriginal = calculated > 0 ? calcCommercialOriginalPrice(calculated) : ''
    setNewProduct({
      ...newProduct,
      costPrice: val,
      price: calculated > 0 ? calculated : '',
      originalPrice: calculatedOriginal,
    })
  }

  const handleNewTaxChange = (val) => {
    const calculated = calcSellPrice(newProduct.costPrice, val, newProduct.marginRate)
    const calculatedOriginal = calculated > 0 ? calcCommercialOriginalPrice(calculated) : ''
    setNewProduct({
      ...newProduct,
      taxRate: val,
      price: calculated > 0 ? calculated : '',
      originalPrice: calculatedOriginal,
    })
  }

  const handleNewMarginChange = (val) => {
    const calculated = calcSellPrice(newProduct.costPrice, newProduct.taxRate, val)
    const calculatedOriginal = calculated > 0 ? calcCommercialOriginalPrice(calculated) : ''
    setNewProduct({
      ...newProduct,
      marginRate: val,
      price: calculated > 0 ? calculated : '',
      originalPrice: calculatedOriginal,
    })
  }

  // --- Handlers de Cálculo Automático em Tempo Real (Editar) ---
  const handleEditCostChange = (val) => {
    const calculated = calcSellPrice(val, editingProduct.taxRate, editingProduct.marginRate)
    const calculatedOriginal = calculated > 0 ? calcCommercialOriginalPrice(calculated) : (editingProduct.originalPrice || '')
    setEditingProduct({
      ...editingProduct,
      costPrice: val,
      price: calculated > 0 ? calculated : '',
      originalPrice: calculatedOriginal,
    })
  }

  const handleEditTaxChange = (val) => {
    const calculated = calcSellPrice(editingProduct.costPrice, val, editingProduct.marginRate)
    const calculatedOriginal = calculated > 0 ? calcCommercialOriginalPrice(calculated) : (editingProduct.originalPrice || '')
    setEditingProduct({
      ...editingProduct,
      taxRate: val,
      price: calculated > 0 ? calculated : '',
      originalPrice: calculatedOriginal,
    })
  }

  const handleEditMarginChange = (val) => {
    const calculated = calcSellPrice(editingProduct.costPrice, editingProduct.taxRate, val)
    const calculatedOriginal = calculated > 0 ? calcCommercialOriginalPrice(calculated) : (editingProduct.originalPrice || '')
    setEditingProduct({
      ...editingProduct,
      marginRate: val,
      price: calculated > 0 ? calculated : '',
      originalPrice: calculatedOriginal,
    })
  }

  // --- Add Product Handlers ---
  const handleAddProduct = () => {
    const calculatedPrice = calcSellPrice(newProduct.costPrice, newProduct.taxRate, newProduct.marginRate)
    const finalPrice = roundCommercialPrice(parseFloat(newProduct.price) || calculatedPrice)
    const origPrice = newProduct.originalPrice
      ? roundCommercialPrice(newProduct.originalPrice)
      : (finalPrice > 0 ? calcCommercialOriginalPrice(finalPrice) : 0)
    const installments = finalPrice > 300 ? 12 : 6

    addProduct({
      name: newProduct.name.trim(),
      brand: newProduct.brand.trim() || 'Genérica',
      category: newProduct.category,
      costPrice: parseFloat(newProduct.costPrice) || 0,
      taxRate: parseFloat(newProduct.taxRate) || 0,
      marginRate: parseFloat(newProduct.marginRate) || 0,
      price: finalPrice,
      originalPrice: origPrice,
      installments,
      installmentPrice: Math.round((finalPrice / installments) * 100) / 100,
      stock: parseInt(newProduct.stock) || 0,
      ean: newProduct.ean.trim(),
      featured: Boolean(newProduct.featured),
      description: newProduct.description.trim(),
      images: newProduct.images.filter(img => img.trim().length > 0),
      specs: newProduct.specs.filter(s => s.label.trim() && s.value.trim()),
      // Campos Técnicos e Fiscais
      ncm: newProduct.ncm?.trim() || '',
      partNumber: newProduct.partNumber?.trim() || newProduct.mpn?.trim() || '',
      model: newProduct.model?.trim() || '',
      weight: newProduct.weight?.trim() || '',
      dimensions: newProduct.dimensions?.trim() || '',
      // Campos de SEO & Divulgação Orgânica
      slug: newProduct.slug ? slugify(newProduct.slug) : slugify(newProduct.name),
      seo_title: newProduct.seo_title?.trim() || newProduct.name.trim(),
      seo_description: newProduct.seo_description?.trim() || newProduct.description?.trim() || '',
      image_alt: newProduct.image_alt?.trim() || newProduct.name.trim(),
      primary_keyword: newProduct.primary_keyword?.trim() || '',
      mpn: newProduct.mpn?.trim() || newProduct.partNumber?.trim() || '',
      google_category: newProduct.google_category?.trim() || '',
      is_anchor: Boolean(newProduct.is_anchor),
      weekly_offer: Boolean(newProduct.weekly_offer),
      merchant_include: newProduct.merchant_include !== false,
    })

    setNewProduct({
      name: '',
      brand: '',
      category: 'Hardware',
      costPrice: '',
      taxRate: globalTaxRate ?? 10,
      marginRate: 30,
      price: '',
      originalPrice: '',
      stock: '',
      ean: '',
      featured: false,
      description: '',
      images: [''],
      specs: [{ label: '', value: '' }],
      slug: '',
      seo_title: '',
      seo_description: '',
      image_alt: '',
      primary_keyword: '',
      mpn: '',
      partNumber: '',
      model: '',
      ncm: '',
      weight: '',
      dimensions: '',
      google_category: '',
      is_anchor: false,
      weekly_offer: false,
      merchant_include: true,
    })
    setProductViewMode('list')
    setTab('products')
  }

  // --- Edit Product Handlers ---
  const handleStartEdit = (product) => {
    setEditingProduct({
      ...product,
      ncm: product.ncm || '',
      partNumber: product.partNumber || product.mpn || '',
      model: product.model || '',
      weight: product.weight || '',
      dimensions: product.dimensions || '',
      slug: product.slug || slugify(product.name),
      seo_title: product.seo_title || product.name,
      seo_description: product.seo_description || product.description || '',
      image_alt: product.image_alt || product.name,
      primary_keyword: product.primary_keyword || '',
      mpn: product.mpn || product.partNumber || '',
      google_category: product.google_category || '',
      is_anchor: Boolean(product.is_anchor),
      weekly_offer: Boolean(product.weekly_offer),
      merchant_include: product.merchant_include !== false,
      images: product.images?.length ? [...product.images] : [''],
      specs: product.specs?.length ? product.specs.map(s => ({ ...s })) : [{ label: '', value: '' }],
    })
  }

  const handleSaveEdit = (e) => {
    e?.preventDefault()
    if (!editingProduct) return

    const finalPrice = roundCommercialPrice(parseFloat(editingProduct.price) || calcSellPrice(editingProduct.costPrice, editingProduct.taxRate, editingProduct.marginRate))
    const origPrice = editingProduct.originalPrice ? roundCommercialPrice(editingProduct.originalPrice) : null
    const installments = finalPrice > 300 ? 12 : 6

    updateProduct(editingProduct.id, {
      name: editingProduct.name.trim(),
      brand: editingProduct.brand.trim(),
      category: editingProduct.category,
      costPrice: parseFloat(editingProduct.costPrice) || 0,
      taxRate: parseFloat(editingProduct.taxRate) || 0,
      marginRate: parseFloat(editingProduct.marginRate) || 0,
      price: finalPrice,
      originalPrice: origPrice,
      installments,
      installmentPrice: Math.round((finalPrice / installments) * 100) / 100,
      stock: parseInt(editingProduct.stock) || 0,
      ean: editingProduct.ean?.trim() || '',
      featured: Boolean(editingProduct.featured),
      description: editingProduct.description?.trim() || '',
      images: editingProduct.images.filter(img => img.trim().length > 0),
      specs: editingProduct.specs.filter(s => s.label.trim() && s.value.trim()),
      // Campos Técnicos e Fiscais
      ncm: editingProduct.ncm?.trim() || '',
      partNumber: editingProduct.partNumber?.trim() || editingProduct.mpn?.trim() || '',
      model: editingProduct.model?.trim() || '',
      weight: editingProduct.weight?.trim() || '',
      dimensions: editingProduct.dimensions?.trim() || '',
      // Campos de SEO & Divulgação Orgânica
      slug: editingProduct.slug ? slugify(editingProduct.slug) : slugify(editingProduct.name),
      seo_title: editingProduct.seo_title?.trim() || editingProduct.name.trim(),
      seo_description: editingProduct.seo_description?.trim() || editingProduct.description?.trim() || '',
      image_alt: editingProduct.image_alt?.trim() || editingProduct.name.trim(),
      primary_keyword: editingProduct.primary_keyword?.trim() || '',
      mpn: editingProduct.mpn?.trim() || editingProduct.partNumber?.trim() || '',
      google_category: editingProduct.google_category?.trim() || '',
      is_anchor: Boolean(editingProduct.is_anchor),
      weekly_offer: Boolean(editingProduct.weekly_offer),
      merchant_include: editingProduct.merchant_include !== false,
    })

    showToast(`Produto "${editingProduct.name}" atualizado com sucesso! ✅`)
    setEditingProduct(null)
  }

  // Password change
  const handlePasswordChangeSubmit = (e) => {
    e.preventDefault()
    setPassError('')
    setPassSuccess('')

    if (!passForm.current) {
      setPassError('Informe a senha atual.')
      return
    }
    if (passForm.newPass.length < 6) {
      setPassError('A nova senha deve conter no mínimo 6 caracteres.')
      return
    }
    if (passForm.newPass !== passForm.confirm) {
      setPassError('A confirmação da nova senha não confere.')
      return
    }

    const res = changeAdminPassword(passForm.current, passForm.newPass)
    if (res.success) {
      setPassSuccess('Senha alterada com sucesso!')
      setPassForm({ current: '', newPass: '', confirm: '' })
    } else {
      setPassError(res.error)
    }
  }

  // Formulário inteligente e reutilizável de cadastro de novo produto
  const renderAddProductForm = () => (
    <div className="adm-editor-form" style={{ marginTop: 'var(--space-2)' }}>
      <div className="adm-editor-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3>Cadastrar Novo Produto</h3>
          <p>Preencha os dados completos para disponibilizar o item na loja.</p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setProductViewMode('list')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--dark-600)' }}
        >
          <ArrowLeft size={16} /> Voltar para Lista de Produtos
        </button>
      </div>

      <div className="adm-editor-grid">
        {/* Section 1: Basic Info */}
        <div className="adm-editor-section">
          <h4 className="adm-section-title"><Package size={16} /> Dados Cadastrais</h4>
          <div className="adm-form-grid">
            {/* Row 1: Nome (8) + Marca (4) */}
            <div className="adm-field adm-col-8">
              <label>Nome do Produto *</label>
              <input
                className="input-field"
                value={newProduct.name}
                onChange={e => setNewProduct({ ...newProduct, name: e.target.value })}
                placeholder="Ex: Monitor Gamer 27 165Hz IPS"
              />
            </div>
            <div className="adm-field adm-col-4">
              <label>Marca / Fabricante *</label>
              <input
                className="input-field"
                list="brand-suggestions-list"
                value={newProduct.brand}
                onChange={e => setNewProduct({ ...newProduct, brand: e.target.value })}
                placeholder="Selecione ou digite a marca..."
                autoComplete="off"
              />
            </div>

            {/* Row 2: Categoria (4) + Modelo (4) + P/N (4) */}
            <div className="adm-field adm-col-4">
              <label>Categoria / Departamento *</label>
              <select
                className="input-field"
                value={newProduct.category}
                onChange={e => setNewProduct({ ...newProduct, category: e.target.value })}
              >
                <option>Eletrônicos & Tecnologia</option>
                <option>Informática & Periféricos</option>
                <option>Escritório & Suprimentos</option>
                <option>Casa & Utilidades</option>
                <option>Ferramentas & Acessórios</option>
                <option>Hardware</option>
                <option>Periféricos</option>
                <option>Monitores</option>
                <option>Notebooks</option>
                <option>Redes</option>
                <option>Acessórios</option>
                <option>Outros</option>
              </select>
            </div>
            <div className="adm-field adm-col-4">
              <label>Modelo do Produto</label>
              <input
                className="input-field"
                value={newProduct.model || ''}
                onChange={e => setNewProduct({ ...newProduct, model: e.target.value })}
                placeholder="Ex: MI42S, Inspiron 15"
              />
            </div>
            <div className="adm-field adm-col-4">
              <label>Part Number (P/N) / MPN</label>
              <input
                className="input-field"
                value={newProduct.partNumber || ''}
                onChange={e => setNewProduct({ ...newProduct, partNumber: e.target.value, mpn: e.target.value })}
                placeholder="Ex: 946521503, MK270"
              />
            </div>

            {/* Row 3: EAN-13 (4) + NCM (3) + Estoque (2) + Peso (3) */}
            <div className="adm-field adm-col-4">
              <label>Código EAN-13 / Barras</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input-field"
                  value={newProduct.ean}
                  onChange={e => setNewProduct({ ...newProduct, ean: e.target.value })}
                  placeholder="7891234567890"
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ height: 38, padding: '0 10px', flexShrink: 0 }}
                  onClick={() => {
                    const autoEan = generateValidEan13('789')
                    setNewProduct({ ...newProduct, ean: autoEan })
                    showToast(`Código EAN-13 gerado: ${autoEan} 🎲`)
                  }}
                  title="Gerar código de barras EAN-13 válido"
                >
                  <Sparkles size={14} /> Gerar
                </button>
              </div>
            </div>
            <div className="adm-field adm-col-3">
              <label>Classificação Fiscal (NCM)</label>
              <input
                className="input-field"
                value={newProduct.ncm || ''}
                onChange={e => setNewProduct({ ...newProduct, ncm: e.target.value })}
                placeholder="Ex: 8516.50.00"
              />
            </div>
            <div className="adm-field adm-col-2">
              <label>Estoque *</label>
              <input
                className="input-field"
                type="number"
                min="0"
                value={newProduct.stock}
                onChange={e => setNewProduct({ ...newProduct, stock: e.target.value })}
                placeholder="0"
              />
            </div>
            <div className="adm-field adm-col-3">
              <label>Peso Estimado</label>
              <input
                className="input-field"
                value={newProduct.weight || ''}
                onChange={e => setNewProduct({ ...newProduct, weight: e.target.value })}
                placeholder="Ex: 14.500 kg ou 450g"
              />
            </div>

            {/* Row 4: Dimensões (5) + Destaque (7) */}
            <div className="adm-field adm-col-5">
              <label>Dimensões (CxLxA)</label>
              <input
                className="input-field"
                value={newProduct.dimensions || ''}
                onChange={e => setNewProduct({ ...newProduct, dimensions: e.target.value })}
                placeholder="Ex: 54x32x42 cm"
              />
            </div>
            <div className="adm-col-7">
              <label className="adm-checkbox-card">
                <input
                  type="checkbox"
                  checked={newProduct.featured}
                  onChange={e => setNewProduct({ ...newProduct, featured: e.target.checked })}
                />
                <span>⭐ Destacar este produto na vitrine principal da loja</span>
              </label>
            </div>
          </div>
        </div>

        {/* Section 2: Pricing */}
        <div className="adm-editor-section">
          <h4 className="adm-section-title"><DollarSign size={16} /> Precificação & Custos</h4>
          <div className="adm-form-grid">
            {/* Row 1: Custo (3) + Imposto (3) + Margem (3) + Preço Final (3) */}
            <div className="adm-field adm-col-3">
              <label>💰 Preço de Custo (R$) *</label>
              <input
                className="input-field"
                type="number"
                step="0.01"
                value={newProduct.costPrice}
                onChange={e => handleNewCostChange(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div className="adm-field adm-col-3">
              <label>
                <span>Alíquota / Imposto (%) *</span>
                <span className="badge badge-lime" style={{ fontSize: 10, padding: '1px 6px' }}>Padrão: {globalTaxRate}%</span>
              </label>
              <input
                className="input-field"
                type="number"
                step="0.1"
                value={newProduct.taxRate}
                onChange={e => handleNewTaxChange(e.target.value)}
                required
              />
            </div>
            <div className="adm-field adm-col-3">
              <label>📈 Margem Lucro Desejada (%)</label>
              <input
                className="input-field"
                type="number"
                step="0.1"
                value={newProduct.marginRate}
                onChange={e => handleNewMarginChange(e.target.value)}
              />
            </div>
            <div className="adm-field adm-col-3">
              <label>🏷️ Preço de Venda Final (R$) *</label>
              <input
                className="input-field"
                type="number"
                step="0.01"
                value={newProduct.price}
                onChange={e => setNewProduct({ ...newProduct, price: e.target.value })}
                placeholder="Calculado automaticamente"
              />
            </div>

            {/* Row 2: Preço De (4) + Lucro Unitário / Sugestão (8) */}
            <div className="adm-field adm-col-4">
              <label>Preço "De" Riscado (R$)</label>
              <input
                className="input-field"
                type="number"
                step="0.01"
                value={newProduct.originalPrice}
                onChange={e => setNewProduct({ ...newProduct, originalPrice: e.target.value })}
                placeholder="Para simular promoção"
              />
            </div>
            <div className="adm-field adm-col-8">
              <label>Sugestão Calculada & Margem Bruta Estimada</label>
              <div className="adm-profit-badge">
                <div className="adm-profit-item">
                  <span className="adm-profit-label">Sugerido:</span>
                  <span className="adm-profit-val" style={{ color: 'var(--primary-dark)' }}>
                    R$ {calcSellPrice(newProduct.costPrice, newProduct.taxRate, newProduct.marginRate).toFixed(2).replace('.', ',')}
                  </span>
                </div>
                <div className="adm-profit-item">
                  <span className="adm-profit-label">Margem Bruta:</span>
                  <span className="adm-profit-val text-success">
                    + R$ {Math.max(0, (parseFloat(newProduct.price || calcSellPrice(newProduct.costPrice, newProduct.taxRate, newProduct.marginRate)) || 0) - (parseFloat(newProduct.costPrice) || 0)).toFixed(2).replace('.', ',')}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Description */}
        <div className="adm-editor-section">
          <h4 className="adm-section-title"><Layers size={16} /> Descrição do Produto</h4>
          <div className="ck-field">
            <textarea
              className="input-field"
              rows={4}
              value={newProduct.description}
              onChange={e => setNewProduct({ ...newProduct, description: e.target.value })}
              placeholder="Descreva as características técnicas, diferenciais, compatibilidade e garantia..."
              style={{ resize: 'vertical' }}
            />
          </div>
        </div>

        {/* Section 4: Images */}
        <div className="adm-editor-section">
          <div className="adm-section-header-flex">
            <h4 className="adm-section-title"><ImageIcon size={16} /> Galeria de Fotos (URLs)</h4>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ color: 'var(--lime-dark)', borderColor: 'rgba(132, 204, 22, 0.5)', background: 'var(--lime-glow)', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
                onClick={() => handleOpenImageSearch('new')}
              >
                <Search size={14} /> Buscar Fotos na Web
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setNewProduct({ ...newProduct, images: [...newProduct.images, ''] })}
              >
                <Plus size={14} /> Adicionar Manual
              </button>
            </div>
          </div>

          <div className="adm-images-list">
            {newProduct.images.map((img, idx) => (
              <div key={idx} className="adm-image-row">
                <input
                  type="text"
                  className="input-field"
                  placeholder="https://exemplo.com/foto.jpg"
                  value={img}
                  onChange={e => {
                    const updated = [...newProduct.images]
                    updated[idx] = e.target.value
                    setNewProduct({ ...newProduct, images: updated })
                  }}
                />
                {img && (
                  <img src={img} alt="Preview" referrerPolicy="no-referrer" className="adm-img-preview" />
                )}
                {newProduct.images.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--red)' }}
                    onClick={() => {
                      const updated = newProduct.images.filter((_, i) => i !== idx)
                      setNewProduct({ ...newProduct, images: updated })
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Section 5: Specs */}
        <div className="adm-editor-section">
          <div className="adm-section-header-flex">
            <h4 className="adm-section-title"><Sliders size={16} /> Especificações Técnicas (Ficha)</h4>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setNewProduct({ ...newProduct, specs: [...newProduct.specs, { label: '', value: '' }] })}
            >
              <Plus size={14} /> Adicionar Item
            </button>
          </div>

          <div className="adm-specs-list">
            {newProduct.specs.map((spec, idx) => (
              <div key={idx} className="adm-spec-edit-row">
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ex: Conectividade, Capacidade, Resolução..."
                  value={spec.label}
                  onChange={e => {
                    const updated = [...newProduct.specs]
                    updated[idx].label = e.target.value
                    setNewProduct({ ...newProduct, specs: updated })
                  }}
                />
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ex: USB-C, 1TB NVMe, 4K UHD..."
                  value={spec.value}
                  onChange={e => {
                    const updated = [...newProduct.specs]
                    updated[idx].value = e.target.value
                    setNewProduct({ ...newProduct, specs: updated })
                  }}
                />
                {newProduct.specs.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--red)' }}
                    onClick={() => {
                      const updated = newProduct.specs.filter((_, i) => i !== idx)
                      setNewProduct({ ...newProduct, specs: updated })
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Section 6: SEO & Google Merchant Center */}
        <div className="adm-editor-section" style={{ gridColumn: '1 / -1', background: 'var(--dark-50)', border: '1px solid var(--dark-200)', borderRadius: 12, padding: 16 }}>
          <h4 className="adm-section-title"><Globe size={16} /> SEO & Divulgação no Google (Shopping / Merchant)</h4>
          <div className="adm-form-grid" style={{ marginTop: 12 }}>
            <div className="ck-field adm-col-6">
              <label>Slug da URL (URL Amigável):</label>
              <input
                type="text"
                className="input-field"
                placeholder="Ex: teclado-gamer-rgb-infodesk"
                value={newProduct.slug || ''}
                onChange={e => setNewProduct({ ...newProduct, slug: slugify(e.target.value) })}
              />
              <small style={{ color: 'var(--dark-400)', fontSize: 11 }}>Deixe em branco para gerar automaticamente pelo nome</small>
            </div>

            <div className="ck-field adm-col-6">
              <label>Palavra-Chave Principal:</label>
              <input
                type="text"
                className="input-field"
                placeholder="Ex: teclado gamer mecânico"
                value={newProduct.primary_keyword || ''}
                onChange={e => setNewProduct({ ...newProduct, primary_keyword: e.target.value })}
              />
            </div>

            <div className="ck-field adm-col-6">
              <label>Título SEO (&lt;title&gt;):</label>
              <input
                type="text"
                className="input-field"
                placeholder="Título otimizado para o Google"
                value={newProduct.seo_title || ''}
                onChange={e => setNewProduct({ ...newProduct, seo_title: e.target.value })}
              />
            </div>

            <div className="ck-field adm-col-6">
              <label>Texto Alternativo da Foto (Alt Text):</label>
              <input
                type="text"
                className="input-field"
                placeholder="Descrição da foto para Google Imagens e Acessibilidade"
                value={newProduct.image_alt || ''}
                onChange={e => setNewProduct({ ...newProduct, image_alt: e.target.value })}
              />
            </div>

            <div className="ck-field adm-col-6">
              <label>Part Number / MPN do Fabricante:</label>
              <input
                type="text"
                className="input-field"
                placeholder="Ex: KB-RGB-01"
                value={newProduct.mpn || ''}
                onChange={e => setNewProduct({ ...newProduct, mpn: e.target.value })}
              />
            </div>

            <div className="ck-field adm-col-6">
              <label>Categoria do Google Shopping:</label>
              <input
                type="text"
                className="input-field"
                placeholder="Ex: Eletrônicos > Computadores > Periféricos"
                value={newProduct.google_category || ''}
                onChange={e => setNewProduct({ ...newProduct, google_category: e.target.value })}
              />
            </div>

            <div className="ck-field adm-col-12">
              <label>Meta Description SEO:</label>
              <textarea
                className="input-field"
                rows={2}
                placeholder="Resumo que aparecerá nos resultados de busca do Google (140-160 caracteres)"
                value={newProduct.seo_description || ''}
                onChange={e => setNewProduct({ ...newProduct, seo_description: e.target.value })}
                maxLength={160}
              />
            </div>

            <div className="adm-seo-toggles-grid">
              <label className={`adm-toggle-card ${newProduct.is_anchor ? 'active-amber' : ''}`}>
                <input
                  type="checkbox"
                  checked={newProduct.is_anchor}
                  onChange={e => setNewProduct({ ...newProduct, is_anchor: e.target.checked })}
                  style={{ accentColor: 'var(--amber)' }}
                />
                <div className="adm-toggle-card-info">
                  <div className="adm-toggle-card-title">
                    <Star size={15} style={{ color: 'var(--amber)' }} />
                    <span>Produto-Âncora</span>
                  </div>
                  <p className="adm-toggle-card-desc">Destaque prioritário de SEO no Google</p>
                </div>
              </label>

              <label className={`adm-toggle-card ${newProduct.weekly_offer ? 'active-red' : ''}`}>
                <input
                  type="checkbox"
                  checked={newProduct.weekly_offer}
                  onChange={e => setNewProduct({ ...newProduct, weekly_offer: e.target.checked })}
                  style={{ accentColor: 'var(--red)' }}
                />
                <div className="adm-toggle-card-info">
                  <div className="adm-toggle-card-title">
                    <Flame size={15} style={{ color: 'var(--red)' }} />
                    <span>Oferta da Semana</span>
                  </div>
                  <p className="adm-toggle-card-desc">Selo de promoção ativa na vitrine</p>
                </div>
              </label>

              <label className={`adm-toggle-card ${newProduct.merchant_include ? 'active-green' : ''}`}>
                <input
                  type="checkbox"
                  checked={newProduct.merchant_include}
                  onChange={e => setNewProduct({ ...newProduct, merchant_include: e.target.checked })}
                  style={{ accentColor: 'var(--lime-dark)' }}
                />
                <div className="adm-toggle-card-info">
                  <div className="adm-toggle-card-title">
                    <ShoppingBag size={15} style={{ color: 'var(--lime-dark)' }} />
                    <span>Google Shopping</span>
                  </div>
                  <p className="adm-toggle-card-desc">Incluir no feed do Google Merchant</p>
                </div>
              </label>
            </div>
          </div>
        </div>
      </div>

      <div className="adm-editor-actions">
        <button
          type="button"
          className="btn btn-primary"
          style={{ height: 38, padding: '0 20px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}
          onClick={handleAddProduct}
          disabled={!newProduct.name || !newProduct.costPrice}
        >
          <Plus size={16} /> Cadastrar Produto no Catálogo
        </button>
      </div>
    </div>
  )

  const hasSubModalOpen = Boolean(
    editingProduct ||
    productToDelete ||
    showScanner ||
    showImageSearchModal ||
    orderToEditTracking ||
    labelOrderToPrint ||
    labelProduct ||
    (batchOrdersToPrint && batchOrdersToPrint.length > 0) ||
    showSetupWizard
  )

  return (
    <div className="overlay">
      {!hasSubModalOpen && (
        <button
          className="modal-close-floating"
          onClick={(e) => {
            e.stopPropagation()
            setShowAdminDashboard(false)
          }}
          title="Fechar Painel e Voltar à Loja"
          aria-label="Fechar Janela"
        >
          <X size={22} />
        </button>
      )}

      <div className="modal modal-admin" style={{ maxWidth: '1280px', width: '96vw', maxHeight: '95vh' }} onClick={e => e.stopPropagation()}>

        {/* Admin Header */}
        <div className="adm-header">
          <div className="adm-header-title">
            <h2>📊 Painel de Controle</h2>
            <div className="adm-user-badge">
              <Shield size={14} className="adm-shield-icon" />
              <span>{adminSession?.user?.name || adminConfig?.name}</span>
              <span className="adm-user-email">({adminSession?.user?.email || adminConfig?.email})</span>
            </div>
          </div>
          <div className="adm-header-actions">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setShowAdminDashboard(false)}
              title="Fechar painel e voltar à loja"
            >
              Voltar à Loja
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                logoutAdmin()
              }}
              style={{ color: 'var(--red)', fontWeight: 600 }}
              title="Desconectar e encerrar a sessão administrativa"
            >
              <LogOut size={16} /> Encerrar Sessão
            </button>
          </div>
        </div>

        {/* Tabs em Ordem Alfabética */}
        <div className="adm-tabs">
          {[
            { id: 'customers', icon: <Users size={15} />, label: `Clientes (${customers.length})` },
            { id: 'company', icon: <Building2 size={15} />, label: 'Empresa' },
            { id: 'shipping', icon: <Truck size={15} />, label: 'Entregas' },
            { id: 'mercadolivre', icon: <Store size={15} />, label: 'Mercado Livre' },
            { id: 'payments', icon: <CreditCard size={15} />, label: 'Pagamentos' },
            { id: 'orders', icon: <ShoppingCart size={15} />, label: `Pedidos (${orders.length})` },
            { id: 'products', icon: <Package size={15} />, label: `Produtos (${products.length})` },
            { id: 'security', icon: <KeyRound size={15} />, label: 'Senhas' },
            { id: 'marketing', icon: <Globe size={15} />, label: 'SEO' },
            { id: 'overview', icon: <BarChart3 size={15} />, label: 'Visão Geral' },
          ].map(t => (
            <button key={t.id} className={`adm-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>

        <div className="adm-body">
          {/* Overview */}
          {tab === 'overview' && (
            <div className="adm-overview">
              <AdminSectionHeader
                icon={BarChart3}
                iconColor="#0284c7"
                iconBg="#e0f2fe"
                title="Visão Geral do E-commerce"
                badge={<span className="badge badge-lime" style={{ fontSize: '11px', fontWeight: 700 }}>Tempo Real</span>}
                description="Métricas consolidadas de receita, volume de pedidos, catálogo ativo e monitoramento fiscal da loja."
              />
              <div className="adm-stat-grid">
                <div className="adm-stat" style={{ '--accent': 'var(--lime)' }}>
                  <DollarSign size={24} />
                  <div>
                    <span className="adm-stat-value">R$ {totalRevenue.toFixed(2).replace('.', ',')}</span>
                    <span className="adm-stat-label">Receita Total</span>
                  </div>
                </div>
                <div className="adm-stat" style={{ '--accent': 'var(--amber)' }}>
                  <ShoppingCart size={24} />
                  <div>
                    <span className="adm-stat-value">{totalOrders}</span>
                    <span className="adm-stat-label">Pedidos</span>
                  </div>
                </div>
                <div className="adm-stat" style={{ '--accent': '#8B5CF6' }}>
                  <Package size={24} />
                  <div>
                    <span className="adm-stat-value">{totalProducts}</span>
                    <span className="adm-stat-label">Produtos Cadastrados</span>
                  </div>
                </div>
                <div className="adm-stat" style={{ '--accent': 'var(--red)' }}>
                  <AlertTriangle size={24} />
                  <div>
                    <span className="adm-stat-value">{lowStock}</span>
                    <span className="adm-stat-label">Estoque Baixo (&le; 5)</span>
                  </div>
                </div>
              </div>

              {/* Card de Configuração Fiscal Unificada (Alíquota Global) */}
              <div className="adm-tax-card" style={{ marginTop: 'var(--space-6)' }}>
                <div className="adm-tax-header">
                  <div className="adm-tax-icon-wrap">
                    <Sliders size={20} />
                  </div>
                  <div>
                    <h4 style={{ fontSize: 'var(--text-base)', fontWeight: 700, margin: 0 }}>
                      Alíquota Fiscal & Impostos Globais
                    </h4>
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--dark-500)', margin: '2px 0 0 0' }}>
                      Imposto unificado padrão aplicado automaticamente em todos os produtos da loja
                    </p>
                  </div>
                </div>

                <div className="adm-tax-control">
                  <div className="adm-tax-input-group">
                    <label style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--dark-600)', marginBottom: 4, display: 'block' }}>
                      Alíquota Geral de Imposto (%):
                    </label>
                    <div className="adm-tax-field-flex">
                      <div className="input-wrap" style={{ maxWidth: 160 }}>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          className="input-field"
                          value={taxInput}
                          onChange={e => setTaxInput(e.target.value)}
                          placeholder="Ex: 10"
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => updateGlobalTaxRate(taxInput, true)}
                      >
                        <Sparkles size={14} /> Atualizar em Todos os Produtos ({products.length})
                      </button>
                    </div>
                  </div>
                  <span className="adm-tax-helper-text">
                    💡 Ao atualizar, os preços de venda e preços riscados de todos os <strong>{products.length} produtos</strong> são recalculados automaticamente com base no custo, margem e no novo imposto de <strong>{taxInput}%</strong>, aplicando o arredondamento comercial (terminação em 5 ou 9).
                  </span>
                </div>
              </div>

              {/* Recent orders */}
              <h3 style={{ marginTop: 'var(--space-6)', marginBottom: 'var(--space-3)' }}>Pedidos Recentes</h3>
              {orders.length === 0 ? (
                <p style={{ color: 'var(--dark-400)', fontSize: 'var(--text-sm)' }}>Nenhum pedido realizado ainda.</p>
              ) : (
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead><tr><th>Pedido</th><th>Cliente</th><th>Total</th><th>Status</th></tr></thead>
                    <tbody>
                      {orders.slice(0, 5).map(o => (
                        <tr key={o.id}>
                          <td><strong>{o.id}</strong></td>
                          <td>{o.cliente?.nome || 'N/A'}</td>
                          <td>R$ {(o.total || 0).toFixed(2).replace('.', ',')}</td>
                          <td><span className={`badge badge-${o.status === 'Pendente' ? 'amber' : o.status === 'Pago' ? 'lime' : 'dark'}`}>{o.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Clientes */}
          {tab === 'customers' && (
            <AdminCustomersSection />
          )}

          {/* SEO e Divulgação Multiloja */}
          {tab === 'marketing' && (
            <AdminMarketingSection
              products={products}
              orders={orders}
              companyData={companyData}
              showToast={showToast}
              onEditProduct={(prod) => {
                setEditingProduct(prod)
              }}
            />
          )}

          {/* Products Management (Catálogo & Cadastro Inteligente) */}
          {(tab === 'products' || tab === 'add') && (
            <div className="adm-products">
              <AdminSectionHeader
                icon={Package}
                iconColor="#7c3aed"
                iconBg="#f3e8ff"
                title="Catálogo & Gestão de Produtos"
                badge={<span className="badge badge-cyan" style={{ fontSize: '11px', fontWeight: 700 }}>{products.length} itens</span>}
                description="Gerenciamento completo de estoque, precificação comercial com margem, ficha técnica e publicação."
                actions={
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${productViewMode === 'list' ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => setProductViewMode('list')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Package size={15} /> Ver Lista
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${productViewMode === 'add' ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => setProductViewMode('add')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <Plus size={15} /> Cadastrar Produto
                    </button>
                  </div>
                }
              />

              {/* Header inteligente de alternância interna */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
                marginBottom: 'var(--space-4)',
                borderBottom: '1px solid var(--dark-200)',
                paddingBottom: '12px'
              }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${productViewMode === 'list' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setProductViewMode('list')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Package size={16} /> Catálogo de Produtos ({products.length})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${productViewMode === 'add' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setProductViewMode('add')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Plus size={16} /> Cadastrar Produto
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setShowScanner(true)}
                    style={{
                      borderColor: 'var(--lime)',
                      color: 'var(--lime-dark)',
                      background: 'var(--lime-glow)',
                      fontWeight: 700,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6
                    }}
                    title="Identificar e cadastrar produto por código de barras ou descrição com IA"
                  >
                    <Camera size={16} /> Scanner / IA
                  </button>
                  {products.length > 0 && productViewMode === 'list' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={handleExportCsv}
                        title="Exportar catálogo completo de produtos para planilha CSV compatível com Excel"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <Download size={14} /> Exportar CSV
                      </button>

                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => csvFileInputRef.current?.click()}
                        disabled={isImportingCsv}
                        title="Importar produtos em lote a partir de uma planilha CSV"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        {isImportingCsv ? <Loader2 size={14} className="spin" /> : <FileSpreadsheet size={14} />}
                        <span>{isImportingCsv ? 'Importando...' : 'Importar CSV'}</span>
                      </button>

                      <input
                        ref={csvFileInputRef}
                        type="file"
                        accept=".csv, text/csv"
                        style={{ display: 'none' }}
                        onChange={handleImportCsv}
                      />

                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={handleDownloadCsvTemplate}
                        title="Baixar planilha modelo para preenchimento"
                        style={{ fontSize: '11px', color: 'var(--dark-500)', textDecoration: 'underline' }}
                      >
                        Modelo CSV
                      </button>
                    </>
                  )}
                </div>

                {productViewMode === 'add' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setProductViewMode('list')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--dark-600)' }}
                  >
                    <ArrowLeft size={16} /> Voltar para Lista
                  </button>
                )}
              </div>

              {productViewMode === 'add' ? (
                renderAddProductForm()
              ) : (
                <>
                  {/* Product Search & Quick Actions */}
                  <div className="adm-products-bar">
                    <div className="adm-search-input-wrap">
                      <Search size={16} className="adm-search-icon" />
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Buscar por nome, marca, categoria ou EAN..."
                        value={productSearch}
                        onChange={e => setProductSearch(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Produto</th>
                      <th>Marca / Cat.</th>
                      <th>Custo</th>
                      <th>Preço de Venda</th>
                      <th>Estoque</th>
                      <th>Destaque</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAdminProducts.length === 0 ? (
                      <tr>
                        <td colSpan="7" style={{ textAlign: 'center', padding: '30px', color: 'var(--dark-400)' }}>
                          Nenhum produto encontrado.
                        </td>
                      </tr>
                    ) : (
                      filteredAdminProducts.map(p => (
                        <tr key={p.id}>
                          <td style={{ minWidth: 220 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <img
                                src={p.images?.[0] || 'https://via.placeholder.com/60'}
                                alt=""
                                style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'contain', background: '#ffffff', border: '1px solid var(--dark-200)', padding: 2 }}
                              />
                              <div>
                                <strong style={{ fontSize: 'var(--text-sm)', display: 'block' }}>{p.name}</strong>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '3px', alignItems: 'center' }}>
                                  {p.ean && <span style={{ fontSize: '11px', color: 'var(--dark-400)', fontFamily: 'monospace' }}>EAN: {p.ean}</span>}
                                  {p.ncm && <span className="badge" style={{ fontSize: '10px', padding: '1px 5px', background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1' }}>NCM: {p.ncm}</span>}
                                  {(p.partNumber || p.mpn) && <span className="badge" style={{ fontSize: '10px', padding: '1px 5px', background: '#e0e7ff', color: '#3730a3', border: '1px solid #c7d2fe' }}>P/N: {p.partNumber || p.mpn}</span>}
                                  {p.model && <span className="badge" style={{ fontSize: '10px', padding: '1px 5px', background: '#f3f4f6', color: '#374151', border: '1px solid #e5e7eb' }}>Mod: {p.model}</span>}
                                  {p.weight && <span className="badge" style={{ fontSize: '10px', padding: '1px 5px', background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' }}>⚖️ {p.weight}</span>}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span style={{ display: 'block', fontWeight: 600 }}>{p.brand}</span>
                            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--dark-500)' }}>{p.category}</span>
                          </td>
                          <td style={{ color: 'var(--dark-500)' }}>
                            R$ {(parseFloat(p.costPrice) || 0).toFixed(2).replace('.', ',')}
                          </td>
                          <td style={{ minWidth: 140 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span style={{ fontSize: '11px', color: 'var(--dark-500)', fontWeight: 600 }}>R$</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                className="input-field"
                                value={quickEdits[p.id]?.price !== undefined ? quickEdits[p.id].price : p.price}
                                onChange={e => handleQuickPriceChange(p.id, e.target.value)}
                                onBlur={() => handleQuickPriceSave(p)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    handleQuickPriceSave(p)
                                    e.target.blur()
                                  }
                                }}
                                style={{
                                  width: '90px',
                                  padding: '4px 6px',
                                  fontSize: '13px',
                                  fontWeight: 700,
                                  color: 'var(--dark-900)',
                                  borderColor: quickEdits[p.id]?.saved ? '#16a34a' : 'var(--dark-200)',
                                  background: quickEdits[p.id]?.saved ? '#f0fdf4' : '#ffffff'
                                }}
                                title="Edite o preço e tecle Enter para salvar"
                              />
                              {quickEdits[p.id]?.saved && (
                                <Check size={14} style={{ color: '#16a34a' }} />
                              )}
                            </div>
                            {p.originalPrice && (
                              <span style={{ display: 'block', fontSize: '11px', color: 'var(--dark-400)', textDecoration: 'line-through', marginTop: 2 }}>
                                De: R$ {(parseFloat(p.originalPrice) || 0).toFixed(2).replace('.', ',')}
                              </span>
                            )}
                          </td>
                          <td style={{ minWidth: 100 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <input
                                type="number"
                                min="0"
                                className="input-field"
                                value={quickEdits[p.id]?.stock !== undefined ? quickEdits[p.id].stock : p.stock}
                                onChange={e => handleQuickStockChange(p.id, e.target.value)}
                                onBlur={() => handleQuickStockSave(p)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    handleQuickStockSave(p)
                                    e.target.blur()
                                  }
                                }}
                                style={{
                                  width: '64px',
                                  padding: '4px 6px',
                                  fontSize: '13px',
                                  fontWeight: 700,
                                  borderColor: quickEdits[p.id]?.saved ? '#16a34a' : (p.stock <= 0 ? 'var(--red)' : p.stock <= 5 ? 'var(--amber)' : 'var(--dark-200)'),
                                  background: quickEdits[p.id]?.saved ? '#f0fdf4' : '#ffffff'
                                }}
                                title="Edite o estoque e tecle Enter para salvar"
                              />
                              <span style={{ fontSize: '11px', color: 'var(--dark-400)' }}>un.</span>
                              {quickEdits[p.id]?.saved && (
                                <Check size={14} style={{ color: '#16a34a' }} />
                              )}
                            </div>
                          </td>
                          <td>
                            {p.featured ? (
                              <span className="badge badge-amber">★ Destaque</span>
                            ) : (
                              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--dark-400)' }}>Normal</span>
                            )}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={() => handleStartEdit(p)}
                                title="Editar todas as informações do produto"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <Pencil size={14} />
                                <span>Editar</span>
                              </button>
                              <button
                                className="btn btn-outline btn-sm"
                                onClick={() => setLabelProduct(p)}
                                title="Imprimir Etiqueta de Código de Barras"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, borderColor: 'var(--lime)', color: 'var(--lime-dark)' }}
                              >
                                <Printer size={14} />
                                <span>Etiqueta</span>
                              </button>
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ color: 'var(--red)' }}
                                onClick={() => setProductToDelete(p)}
                                title="Excluir produto"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

          {/* Orders */}
          {tab === 'orders' && (
            <div style={{ width: '100%' }}>
              <AdminSectionHeader
                icon={ShoppingCart}
                iconColor="#d97706"
                iconBg="#fef3c7"
                title="Gestão de Pedidos & Vendas"
                badge={<span className="badge badge-amber" style={{ fontSize: '11px', fontWeight: 700 }}>{orders.length} pedidos</span>}
                description="Acompanhe o fluxo de compras dos clientes, status de pagamento, faturamento e logística de despacho."
              />

              {/* Barra de Filtros Rápidos por Status e Busca */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '12px',
                marginBottom: '16px'
              }}>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${orderStatusFilter === 'all' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setOrderStatusFilter('all')}
                  >
                    Todos ({orders.length})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${orderStatusFilter === 'Pendente' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setOrderStatusFilter('Pendente')}
                    style={orderStatusFilter === 'Pendente' ? { background: '#ca8a04', borderColor: '#ca8a04', color: '#fff' } : { borderColor: '#fde047', color: '#854d0e' }}
                  >
                    ⏳ Pendentes ({pendingOrdersCount})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${orderStatusFilter === 'Pago' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setOrderStatusFilter('Pago')}
                    style={orderStatusFilter === 'Pago' ? { background: '#16a34a', borderColor: '#16a34a', color: '#fff' } : { borderColor: '#86efac', color: '#166534' }}
                  >
                    ✓ Pagos ({paidOrdersCount})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${orderStatusFilter === 'Em Separação' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setOrderStatusFilter('Em Separação')}
                  >
                    📦 Em Separação ({processingOrdersCount})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${orderStatusFilter === 'Enviado' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setOrderStatusFilter('Enviado')}
                  >
                    🚚 Enviados ({shippedOrdersCount})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${orderStatusFilter === 'Entregue' ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setOrderStatusFilter('Entregue')}
                  >
                    🎉 Entregues ({deliveredOrdersCount})
                  </button>
                </div>

                <div className="adm-search-input-wrap" style={{ maxWidth: '320px', margin: 0 }}>
                  <Search size={16} className="adm-search-icon" />
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Buscar pedido, cliente, tel..."
                    value={orderSearch}
                    onChange={e => setOrderSearch(e.target.value)}
                  />
                </div>
              </div>

              {/* Banner de Recuperação de Carrinho Abandonado */}
              {pendingOrdersCount > 0 && (
                <div style={{
                  background: 'linear-gradient(135deg, rgba(234, 179, 8, 0.12), rgba(245, 158, 11, 0.04))',
                  border: '1px solid rgba(234, 179, 8, 0.35)',
                  borderRadius: '12px',
                  padding: '14px 18px',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ width: 38, height: 38, borderRadius: '50%', background: '#fef08a', color: '#854d0e', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Sparkles size={20} />
                    </div>
                    <div>
                      <strong style={{ fontSize: '13.5px', color: '#713f12', display: 'block' }}>
                        Recuperação de Carrinho Abandonado (1-Click)
                      </strong>
                      <span style={{ fontSize: '12px', color: '#854d0e' }}>
                        Você possui <strong>{pendingOrdersCount} {pendingOrdersCount > 1 ? 'pedidos aguardando pagamento' : 'pedido aguardando pagamento'}</strong>. Envie um lembrete empático via WhatsApp com a chave Pix ou desconto para fechar a venda!
                      </span>
                    </div>
                  </div>
                  {orderStatusFilter !== 'Pendente' && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setOrderStatusFilter('Pendente')}
                      style={{ borderColor: '#ca8a04', color: '#854d0e', fontWeight: 600, background: '#ffffff' }}
                    >
                      Ver {pendingOrdersCount} Pendentes
                    </button>
                  )}
                </div>
              )}

              {orders.length === 0 ? (
                <div className="empty-state">
                  <ShoppingCart size={48} />
                  <p>Nenhum pedido registrado</p>
                </div>
              ) : filteredOrders.length === 0 ? (
                <div className="empty-state" style={{ padding: '40px 20px' }}>
                  <Search size={40} style={{ color: 'var(--dark-400)', marginBottom: 8 }} />
                  <p style={{ fontWeight: 600, color: 'var(--dark-700)' }}>Nenhum pedido encontrado com este filtro.</p>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setOrderStatusFilter('all'); setOrderSearch(''); }}>
                    Limpar Filtros
                  </button>
                </div>
              ) : (
                <div className="adm-table-wrap">
                  {/* Barra Flutuante de Ações em Lote */}
                  {selectedOrderIds.length > 0 && (
                    <div style={{
                      background: '#0f172a',
                      color: '#ffffff',
                      borderRadius: '10px',
                      padding: '10px 18px',
                      marginBottom: '14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '10px',
                      boxShadow: '0 4px 14px rgba(0,0,0,0.2)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          background: 'var(--lime)',
                          color: '#0f172a',
                          padding: '2px 8px',
                          borderRadius: '12px',
                          fontWeight: 800,
                          fontSize: '12px'
                        }}>
                          {selectedOrderIds.length}
                        </span>
                        <span style={{ fontSize: '13px', fontWeight: 600 }}>
                          {selectedOrderIds.length === 1 ? 'pedido selecionado' : 'pedidos selecionados'} para postagem
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={handlePrintBatchLabels}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                        >
                          <Printer size={15} /> Imprimir {selectedOrderIds.length} Etiquetas em Lote
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setSelectedOrderIds([])}
                          style={{ color: '#94a3b8', fontSize: '12px' }}
                        >
                          Desmarcar Todos
                        </button>
                      </div>
                    </div>
                  )}

                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={filteredOrders.length > 0 && selectedOrderIds.length === filteredOrders.length}
                            onChange={() => toggleSelectAllOrders(filteredOrders)}
                            title="Selecionar todos os pedidos visíveis"
                            style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                          />
                        </th>
                        <th>Pedido</th><th>Data</th><th>Cliente</th><th>Pagamento</th><th>Total</th><th>Status</th><th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredOrders.map(o => (
                        <tr
                          key={o.id}
                          style={selectedOrderIds.includes(o.id) ? { background: 'rgba(132, 204, 22, 0.08)' } : {}}
                        >
                          <td style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={selectedOrderIds.includes(o.id)}
                              onChange={() => toggleOrderSelection(o.id)}
                              style={{ cursor: 'pointer', width: '16px', height: '16px' }}
                            />
                          </td>
                          <td><strong>{o.id}</strong></td>
                          <td>{new Date(o.date).toLocaleDateString('pt-BR')}</td>
                          <td>
                            <div>
                              <strong>{o.cliente?.nome || o.customerName || 'Cliente'}</strong>
                              {(o.cliente?.cidade || o.cliente?.estado) ? (
                                <span style={{ display: 'block', fontSize: '11px', color: 'var(--dark-400)' }}>
                                  {[o.cliente?.cidade, o.cliente?.estado].filter(Boolean).join(' / ')}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td><span className="badge badge-dark">{o.paymentMethod || 'N/A'}</span></td>
                          <td><strong>R$ {(o.total || 0).toFixed(2).replace('.', ',')}</strong></td>
                          <td>
                            <select
                              value={o.status}
                              onChange={e => updateOrderStatus(o.id, e.target.value)}
                              className="input-field"
                              style={{ padding: '4px 8px', fontSize: 'var(--text-xs)', width: 'auto' }}
                            >
                              <option>Pendente</option>
                              <option>Pago</option>
                              <option>Em Separação</option>
                              <option>Enviado</option>
                              <option>Entregue</option>
                              <option>Cancelado</option>
                            </select>
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              {/* Botão de Etiqueta e Declaração de Conteúdo */}
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => setLabelOrderToPrint(o)}
                                title="Imprimir Etiqueta Oficial dos Correios e Declaração de Conteúdo"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, borderColor: '#0284c7', color: '#0284c7' }}
                              >
                                <Printer size={13} />
                                <span>Etiqueta</span>
                              </button>

                              {/* Botão de Rastreamento dos Correios */}
                              {o.trackingCode ? (
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => openTrackingModal(o.trackingCode)}
                                    title={`Rastrear objeto ${o.trackingCode} em tempo real`}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, borderColor: 'var(--amber)', color: '#b45309' }}
                                  >
                                    <Truck size={13} />
                                    <span>{o.trackingCode}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => {
                                      setOrderToEditTracking(o)
                                      setTrackingCodeInput(o.trackingCode || '')
                                    }}
                                    title="Editar código de rastreamento"
                                    style={{ padding: '4px', color: 'var(--dark-500)' }}
                                  >
                                    <Pencil size={11} />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => {
                                    setOrderToEditTracking(o)
                                    setTrackingCodeInput(o.trackingCode || '')
                                  }}
                                  title="Adicionar código de rastreamento dos Correios"
                                  style={{ fontSize: '11px', color: 'var(--dark-500)' }}
                                >
                                  + Rastreio
                                </button>
                              )}

                              {/* Botão WhatsApp 1-Click para comunicação e recuperação de carrinho */}
                              {o.cliente?.telefone && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => {
                                    let msg = ''
                                    const publicStoreName = getCompanyPublicName(companyData)
                                    if (o.status === 'Pendente') {
                                      msg = buildPaymentReminderMessage(o, companyData)
                                    } else if (o.status === 'Enviado') {
                                      msg = buildShippingNotificationMessage(o, companyData)
                                    } else if (o.status === 'Entregue') {
                                      msg = buildDeliveredNotificationMessage(o, companyData)
                                    } else {
                                      msg = `Olá ${o.cliente?.nome || ''}! Aqui é da *${publicStoreName}* referente ao seu Pedido *#${o.id}*. Status atual: *${o.status}*. Se tiver qualquer dúvida, estamos à disposição!`
                                    }
                                    const link = createWhatsAppLink(o.cliente.telefone, msg)
                                    window.open(link, '_blank', 'noopener,noreferrer')
                                  }}
                                  title={`Enviar notificação via WhatsApp (${o.status === 'Pendente' ? 'Recuperação de Carrinho Abandonado' : o.status === 'Enviado' ? 'Código de Rastreio' : 'Atualização'})`}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    background: o.status === 'Pendente' ? '#16a34a' : '#25D366',
                                    color: '#ffffff',
                                    border: 'none',
                                    padding: o.status === 'Pendente' ? '5px 10px' : '4px 8px',
                                    borderRadius: '6px',
                                    fontWeight: 700,
                                    fontSize: '11px',
                                    cursor: 'pointer',
                                    boxShadow: o.status === 'Pendente' ? '0 2px 6px rgba(22, 163, 74, 0.3)' : 'none'
                                  }}
                                >
                                  <MessageCircle size={13} />
                                  <span>{o.status === 'Pendente' ? 'Recuperar no Zap' : 'WhatsApp'}</span>
                                </button>
                              )}

                              {/* Botão de Excluir Pedido */}
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => {
                                  if (window.confirm(`Tem certeza que deseja excluir o pedido #${o.id}? Essa ação apagará o pedido definitivamente.`)) {
                                    deleteOrder(o.id)
                                  }
                                }}
                                title="Excluir este pedido"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  padding: '5px',
                                  borderRadius: '6px',
                                  color: 'var(--red, #ef4444)',
                                  border: '1px solid rgba(239, 68, 68, 0.2)',
                                  background: 'rgba(239, 68, 68, 0.05)',
                                  cursor: 'pointer'
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Shipping & Delivery Tab (Correios Multiempresa) */}
          {tab === 'shipping' && (
            <div className="adm-shipping-tab" style={{ width: '100%' }}>
              <AdminSectionHeader
                icon={Truck}
                iconColor="#0284c7"
                iconBg="#e0f2fe"
                title="Configurações de Frete & Entregas — Correios"
                badge={<span className="badge badge-blue" style={{ fontSize: '11px', fontWeight: 700 }}>API CWS Oficial</span>}
                description="Gerencie o contrato comercial dos Correios, credenciais de API e modalidades de envio ativas (SEDEX e PAC)."
              />

              <div className="adm-sec-card" style={{ width: '100%', boxSizing: 'border-box' }}>
                <form onSubmit={handleSaveCorreios} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                  {/* Status Geral */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px', background: 'var(--dark-50)', borderRadius: '10px', border: '1px solid var(--dark-200)' }}>
                    <div>
                      <strong style={{ display: 'block', fontSize: 'var(--text-md)' }}>Integração Oficial dos Correios</strong>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--dark-500)' }}>
                        Quando ativada, o cálculo de frete no carrinho e checkout consultará seu contrato dos Correios em tempo real.
                      </span>
                    </div>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={correiosForm.enabled}
                        onChange={e => setCorreiosForm({ ...correiosForm, enabled: e.target.checked })}
                        style={{ width: '18px', height: '18px', accentColor: '#16a34a' }}
                      />
                      <span>{correiosForm.enabled ? 'Ativada' : 'Desativada'}</span>
                    </label>
                  </div>

                  {/* Multiempresa / Loja */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 'var(--space-4)' }}>
                    <div className="ck-field">
                      <label>Identificador da Loja / Empresa (Store ID):</label>
                      <input
                        type="text"
                        className="input-field"
                        value={correiosForm.storeId}
                        onChange={e => setCorreiosForm({ ...correiosForm, storeId: e.target.value })}
                        placeholder="default"
                      />
                      <small style={{ color: 'var(--dark-400)', fontSize: '11px' }}>Permite configurações de frete isoladas por empresa/filial</small>
                    </div>

                    <div className="ck-field">
                      <label>CEP de Origem das Encomendas:</label>
                      <input
                        type="text"
                        className="input-field"
                        value={correiosForm.cepOrigem}
                        onChange={e => setCorreiosForm({ ...correiosForm, cepOrigem: formatCep(e.target.value) })}
                        placeholder="70673-631"
                        maxLength={9}
                      />
                      <small style={{ color: 'var(--dark-400)', fontSize: '11px' }}>CEP de onde saem as mercadorias</small>
                    </div>
                  </div>

                  {/* Credenciais Oficiais */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 'var(--space-4)' }}>
                    <div className="ck-field">
                      <label>Usuário / ID Correios:</label>
                      <input
                        type="text"
                        className="input-field"
                        value={correiosForm.usuario}
                        onChange={e => setCorreiosForm({ ...correiosForm, usuario: e.target.value })}
                        placeholder="Ex: seu-usuario ou CNPJ"
                      />
                    </div>

                    <div className="ck-field">
                      <label>Código de Acesso às APIs (Token/Senha):</label>
                      <div style={{ position: 'relative' }}>
                        <input
                          type={showCodigoAcesso ? 'text' : 'password'}
                          className="input-field"
                          value={correiosForm.codigoAcesso || ''}
                          onChange={e => setCorreiosForm({ ...correiosForm, codigoAcesso: e.target.value })}
                          placeholder="Insira o código de acesso às APIs"
                          style={{ paddingRight: '40px' }}
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCodigoAcesso(!showCodigoAcesso)}
                          style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--dark-500)' }}
                          title={showCodigoAcesso ? 'Ocultar Código' : 'Exibir Código'}
                        >
                          {showCodigoAcesso ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                      <small style={{ color: 'var(--dark-400)', fontSize: '11px' }}>
                        {correiosForm.codigoAcesso ? '🔒 Token salvo e protegido. Clique no olho para visualizar ou digite para alterar.' : 'Chave gerada no portal Meu Correios'}
                      </small>
                    </div>
                  </div>

                  {/* Contrato e DR */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 'var(--space-4)' }}>
                    <div className="ck-field">
                      <label>Número do Contrato:</label>
                      <input
                        type="text"
                        className="input-field"
                        value={correiosForm.contrato}
                        onChange={e => setCorreiosForm({ ...correiosForm, contrato: e.target.value })}
                        placeholder="Ex: 9912345678"
                      />
                    </div>

                    <div className="ck-field">
                      <label>DR / Superintendência Estadual:</label>
                      <input
                        type="text"
                        className="input-field"
                        value={correiosForm.dr}
                        onChange={e => setCorreiosForm({ ...correiosForm, dr: e.target.value })}
                        placeholder="Ex: 10 (DF)"
                      />
                      <small style={{ color: 'var(--dark-400)', fontSize: '11px' }}>Ex: 10 para DF, 04 para SP, etc.</small>
                    </div>
                  </div>

                  {/* Modalidades de Entrega */}
                  <div style={{ padding: '16px', background: 'var(--dark-50)', borderRadius: '10px', border: '1px solid var(--dark-200)' }}>
                    <label style={{ display: 'block', marginBottom: '10px', fontWeight: 600 }}>Modalidades Habilitadas na Loja:</label>
                    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={correiosForm.pacEnabled}
                          onChange={e => setCorreiosForm({ ...correiosForm, pacEnabled: e.target.checked })}
                          style={{ width: '16px', height: '16px', accentColor: '#0284c7' }}
                        />
                        <span><strong>PAC</strong> (Encomenda Econômica)</span>
                      </label>

                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={correiosForm.sedexEnabled}
                          onChange={e => setCorreiosForm({ ...correiosForm, sedexEnabled: e.target.checked })}
                          style={{ width: '16px', height: '16px', accentColor: '#0284c7' }}
                        />
                        <span><strong>SEDEX</strong> (Encomenda Expressa)</span>
                      </label>
                    </div>
                  </div>

                  {/* Ações */}
                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: 'var(--space-2)' }}>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={isSavingCorreios}
                    >
                      {isSavingCorreios ? 'Salvando...' : 'Salvar Configurações'}
                    </button>

                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={handleTestCorreios}
                      disabled={isTestingCorreios}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', borderColor: '#0284c7', color: '#0284c7' }}
                    >
                      {isTestingCorreios ? (
                        <><Loader2 size={16} className="spinner" style={{ animation: 'spin 1s linear infinite' }} /> Testando Conexão...</>
                      ) : (
                        <><RefreshCw size={16} /> Testar Conexão</>
                      )}
                    </button>
                  </div>

                  {/* Painel de Resultados do Teste */}
                  {testResults && (
                    <div style={{ marginTop: 'var(--space-4)', padding: '20px', borderRadius: '10px', background: testResults.success ? '#f0fdf4' : '#fff7ed', border: `1px solid ${testResults.success ? '#bbf7d0' : '#fed7aa'}` }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                        {testResults.success ? (
                          <CheckCircle2 size={24} style={{ color: '#16a34a' }} />
                        ) : (
                          <AlertCircle size={24} style={{ color: '#ea580c' }} />
                        )}
                        <div>
                          <strong style={{ fontSize: '1rem', color: testResults.success ? '#166534' : '#9a3412', display: 'block' }}>
                            {testResults.success ? 'Diagnóstico Concluído com Sucesso' : 'Diagnóstico dos Correios'}
                          </strong>
                          <span style={{ fontSize: '12px', color: testResults.success ? '#15803d' : '#c2410c' }}>
                            {testResults.message} {testResults.drIdentificada && `(DR Confirmada: ${testResults.drIdentificada})`}
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                        {testResults.results?.map((res, i) => (
                          <div
                            key={i}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '8px',
                              padding: '10px 12px',
                              background: '#fff',
                              borderRadius: '6px',
                              border: `1px solid ${res.ok ? '#dcfce7' : '#fee2e2'}`
                            }}
                          >
                            <span style={{ color: res.ok ? '#16a34a' : '#ef4444', fontWeight: 'bold', fontSize: '16px' }}>
                              {res.ok ? '✓' : '✗'}
                            </span>
                            <div>
                              <strong style={{ fontSize: '12px', color: 'var(--dark-800)', display: 'block' }}>{res.item}</strong>
                              <span style={{ fontSize: '11px', color: 'var(--dark-500)' }}>{res.message}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </form>
              </div>
            </div>
          )}

          {/* Company Data Tab */}
          {tab === 'company' && (
            <div className="adm-editor-form" style={{ width: '100%' }}>
              <AdminSectionHeader
                icon={Building2}
                iconColor="#0284c7"
                iconBg="#e0f2fe"
                title="Dados da Empresa & Identidade Visual"
                badge={<span className="badge badge-blue" style={{ fontSize: '11px', fontWeight: 700 }}>Multiloja Oficial</span>}
                description="Personalize os dados cadastrais, fiscais e a marca do seu e-commerce. As alterações são sincronizadas automaticamente em toda a loja pública."
                actions={
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setShowSetupWizard(true)}
                    style={{
                      borderColor: 'var(--lime)',
                      color: 'var(--lime-dark)',
                      background: 'var(--lime-glow)',
                      fontWeight: 700,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                    title="Abrir Assistente de Configuração Rápida em 3 Passos (White-Label)"
                  >
                    <Sparkles size={15} /> Assistente Setup Wizard
                  </button>
                }
              />

              <form onSubmit={handleSaveCompany} className="adm-editor-grid">
                {/* Linha Superior: Fiscal & Jurídica (Esquerda) + Contatos (Direita) */}
                <div className="adm-company-two-col">
                  {/* 1. Identificação Fiscal & Jurídica */}
                  <div className="adm-editor-section" style={{ height: '100%' }}>
                    <h4 className="adm-section-title">
                      <Briefcase size={16} /> Identificação Fiscal & Jurídica
                    </h4>
                    <div className="adm-form-grid">
                      <div className="ck-field adm-col-12">
                        <label>Razão Social *</label>
                        <input
                          className="input-field"
                          value={companyForm.razaoSocial || ''}
                          onChange={e => setCompanyForm({ ...companyForm, razaoSocial: e.target.value })}
                          placeholder="Ex: Minha Empresa Comercial Ltda"
                          required
                        />
                      </div>
                      <div className="ck-field adm-col-12">
                        <label>Nome Fantasia (Nome Público da Loja) *</label>
                        <input
                          className="input-field"
                          value={companyForm.nomeFantasia || ''}
                          onChange={e => setCompanyForm({ ...companyForm, nomeFantasia: e.target.value })}
                          placeholder="Ex: Minha Loja Store"
                          required
                        />
                        <span style={{ fontSize: '11px', color: 'var(--dark-500)', marginTop: '2px', display: 'block' }}>
                          💡 Exibido no cabeçalho, título do navegador e rodapé.
                        </span>
                      </div>
                      <div className="ck-field adm-col-4">
                        <label>CNPJ *</label>
                        <input
                          className="input-field"
                          value={companyForm.cnpj || ''}
                          onChange={e => setCompanyForm({ ...companyForm, cnpj: formatCnpj(e.target.value) })}
                          placeholder="00.000.000/0000-00"
                          maxLength={18}
                        />
                      </div>
                      <div className="ck-field adm-col-4">
                        <label>Inscrição Estadual (IE)</label>
                        <input
                          className="input-field"
                          value={companyForm.inscricaoEstadual || ''}
                          onChange={e => setCompanyForm({ ...companyForm, inscricaoEstadual: e.target.value })}
                          placeholder="Ex: 07.123.456/001-00 ou Isento"
                        />
                      </div>
                      <div className="ck-field adm-col-4">
                        <label>Inscrição Municipal (IM)</label>
                        <input
                          className="input-field"
                          value={companyForm.inscricaoMunicipal || ''}
                          onChange={e => setCompanyForm({ ...companyForm, inscricaoMunicipal: e.target.value })}
                          placeholder="Ex: 12345678"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. Contatos & Canais de Atendimento */}
                  <div className="adm-editor-section" style={{ height: '100%' }}>
                    <h4 className="adm-section-title">
                      <Phone size={16} /> Contatos & Canais Oficiais de Atendimento
                    </h4>
                    <div className="adm-form-grid">
                      <div className="ck-field adm-col-12">
                        <label>E-mail de Contato / Institucional *</label>
                        <input
                          type="email"
                          className="input-field"
                          value={companyForm.emailPrincipal || ''}
                          onChange={e => setCompanyForm({ ...companyForm, emailPrincipal: e.target.value })}
                          placeholder="contato@suaempresa.com.br"
                          required
                        />
                      </div>
                      <div className="ck-field adm-col-6">
                        <label>Telefone Fixo</label>
                        <input
                          className="input-field"
                          value={companyForm.telefone || ''}
                          onChange={e => setCompanyForm({ ...companyForm, telefone: formatCompanyPhone(e.target.value) })}
                          placeholder="(61) 3033-0000"
                          maxLength={15}
                        />
                      </div>
                      <div className="ck-field adm-col-6">
                        <label>WhatsApp Oficial da Loja *</label>
                        <input
                          className="input-field"
                          value={companyForm.whatsapp || ''}
                          onChange={e => setCompanyForm({ ...companyForm, whatsapp: formatCompanyPhone(e.target.value) })}
                          placeholder="(61) 9 9999-9999"
                          maxLength={16}
                        />
                        <span style={{ fontSize: '11px', color: 'var(--dark-500)', marginTop: '2px', display: 'block' }}>
                          💬 Utilizado nos botões de contato do rodapé e checkout.
                        </span>
                      </div>
                      <div className="ck-field adm-col-12">
                        <label>Site Oficial / Domínio</label>
                        <input
                          type="url"
                          className="input-field"
                          value={companyForm.site || ''}
                          onChange={e => setCompanyForm({ ...companyForm, site: e.target.value })}
                          placeholder="https://suaempresa.com.br"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. Endereço da Sede & Expedição */}
                <div className="adm-editor-section">
                  <h4 className="adm-section-title">
                    <MapPin size={16} /> Endereço da Sede & Centro de Distribuição
                  </h4>
                  <div className="adm-form-grid">
                    <div className="ck-field adm-col-3">
                      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span>CEP da Sede *</span>
                        {isSearchingCompanyCep && (
                          <span style={{ fontSize: '11px', color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Loader2 size={11} className="spin" /> Buscando...
                          </span>
                        )}
                      </label>
                      <input
                        className="input-field"
                        value={companyForm.cep || ''}
                        onChange={e => handleCompanyCepChange(e.target.value)}
                        placeholder="00000-000"
                        maxLength={9}
                      />
                    </div>
                    <div className="ck-field adm-col-6">
                      <label>Logradouro / Endereço *</label>
                      <input
                        className="input-field"
                        value={companyForm.endereco || ''}
                        onChange={e => setCompanyForm({ ...companyForm, endereco: e.target.value })}
                        placeholder="Ex: Av. Paulista ou CLSW 304 Bloco A"
                        required
                      />
                    </div>
                    <div className="ck-field adm-col-3">
                      <label>Número *</label>
                      <input
                        className="input-field"
                        value={companyForm.numero || ''}
                        onChange={e => setCompanyForm({ ...companyForm, numero: e.target.value })}
                        placeholder="Ex: 108 ou S/N"
                        required
                      />
                    </div>
                    <div className="ck-field adm-col-3">
                      <label>Complemento</label>
                      <input
                        className="input-field"
                        value={companyForm.complemento || ''}
                        onChange={e => setCompanyForm({ ...companyForm, complemento: e.target.value })}
                        placeholder="Ex: Sala 108, Andar 2, Galpão B"
                      />
                    </div>
                    <div className="ck-field adm-col-3">
                      <label>Bairro *</label>
                      <input
                        className="input-field"
                        value={companyForm.bairro || ''}
                        onChange={e => setCompanyForm({ ...companyForm, bairro: e.target.value })}
                        placeholder="Ex: Sudoeste ou Centro"
                        required
                      />
                    </div>
                    <div className="ck-field adm-col-3">
                      <label>Cidade *</label>
                      <input
                        className="input-field"
                        value={companyForm.cidade || ''}
                        onChange={e => setCompanyForm({ ...companyForm, cidade: e.target.value })}
                        placeholder="Ex: Brasília"
                        required
                      />
                    </div>
                    <div className="ck-field adm-col-1">
                      <label>UF *</label>
                      <input
                        className="input-field"
                        value={companyForm.estado || ''}
                        onChange={e => setCompanyForm({ ...companyForm, estado: e.target.value.toUpperCase().slice(0, 2) })}
                        placeholder="DF"
                        maxLength={2}
                        required
                        style={{ textAlign: 'center' }}
                      />
                    </div>
                    <div className="ck-field adm-col-2">
                      <label>País</label>
                      <input
                        className="input-field"
                        value={companyForm.pais || 'Brasil'}
                        onChange={e => setCompanyForm({ ...companyForm, pais: e.target.value })}
                        placeholder="Brasil"
                      />
                    </div>
                  </div>
                </div>

                {/* 4. Identidade Visual & Logotipo */}
                <div className="adm-editor-section">
                  <h4 className="adm-section-title">
                    <ImageIcon size={16} /> Identidade Visual & Logotipo da Loja
                  </h4>
                  
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                    {/* Área de Upload e Prévia da Logo */}
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                      gap: 'var(--space-4)',
                      alignItems: 'start'
                    }}>
                      {/* Box de Prévia */}
                      <div style={{
                        padding: 'var(--space-4)',
                        border: '1px solid var(--dark-200)',
                        borderRadius: 'var(--radius-lg)',
                        background: '#ffffff',
                        textAlign: 'center'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                          <span style={{ fontSize: '11px', color: 'var(--dark-500)', fontWeight: 700, letterSpacing: '0.5px' }}>
                            PRÉVIA DA LOGO
                          </span>
                        </div>
                        
                        <div style={{
                          minHeight: '100px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: '#f8fafc',
                          backgroundImage: 'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
                          backgroundSize: '16px 16px',
                          backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          padding: '16px',
                          marginBottom: '10px'
                        }}>
                          {logoPreview ? (
                            <img
                              src={logoPreview}
                              alt={companyForm.logoAlt || 'Logo da Empresa'}
                              style={{
                                maxHeight: '60px',
                                maxWidth: '100%',
                                objectFit: 'contain'
                              }}
                            />
                          ) : (
                            <span style={{ color: '#64748b', fontSize: '12px', fontStyle: 'italic', fontWeight: 500 }}>
                              Nenhuma logo enviada (exibindo nome em texto)
                            </span>
                          )}
                        </div>

                        {logoPreview && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={handleRemoveCompanyLogo}
                            style={{ color: 'var(--red)', fontSize: '12px' }}
                          >
                            <Trash2 size={13} /> Remover Logo Atual
                          </button>
                        )}
                      </div>

                      {/* Box de Envio de Arquivo */}
                      <div style={{
                        padding: 'var(--space-4)',
                        border: '2px dashed var(--dark-200)',
                        borderRadius: 'var(--radius-lg)',
                        background: '#ffffff',
                        textAlign: 'center',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px'
                      }}>
                        <Upload size={28} style={{ color: 'var(--dark-400)' }} />
                        <strong style={{ fontSize: '13px', color: 'var(--dark-800)' }}>
                          Enviar Nova Logo
                        </strong>
                        <p style={{ fontSize: '11px', color: 'var(--dark-500)', margin: 0, maxWidth: '240px' }}>
                          Aceita formatos <strong>PNG, JPG, JPEG ou WEBP</strong> de até <strong>2 MB</strong>.
                        </p>

                        <label
                          className="btn btn-outline btn-sm"
                          style={{ cursor: 'pointer', marginTop: '4px' }}
                        >
                          <span>Selecionar Arquivo</span>
                          <input
                            type="file"
                            accept="image/png, image/jpeg, image/jpg, image/webp"
                            onChange={handleCompanyLogoUpload}
                            style={{ display: 'none' }}
                          />
                        </label>

                        {logoError && (
                          <span style={{ color: 'var(--red)', fontSize: '11px', fontWeight: 600, marginTop: '4px' }}>
                            ⚠️ {logoError}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Paleta de Cores da Marca / White-Label */}
                    <div style={{
                      padding: '16px',
                      background: 'var(--dark-50)',
                      borderRadius: '12px',
                      border: '1px solid var(--dark-200)',
                      marginBottom: '16px'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                        <div>
                          <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dark-800)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            🎨 Cor Principal da Marca (Tema da Loja / White-Label)
                          </span>
                          <p style={{ fontSize: '11px', color: 'var(--dark-500)', margin: '2px 0 0 0' }}>
                            Altera instantaneamente os botões, realces, ícones e destaques da vitrine inteira para a cor da sua identidade visual.
                          </p>
                        </div>
                        <div style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '4px 10px',
                          borderRadius: '8px',
                          background: '#fff',
                          border: '1px solid #cbd5e1',
                          fontSize: '12px',
                          fontWeight: 600,
                          color: '#334155'
                        }}>
                          <span style={{
                            width: '14px',
                            height: '14px',
                            borderRadius: '50%',
                            backgroundColor: companyForm.corPrimaria || '#84CC16',
                            display: 'inline-block',
                            boxShadow: '0 0 6px rgba(0,0,0,0.15)'
                          }} />
                          <span style={{ fontFamily: 'monospace' }}>{companyForm.corPrimaria || '#84CC16'}</span>
                        </div>
                      </div>

                      {/* Bolinhas de cores pré-selecionadas */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                        {PRESET_BRAND_COLORS.map(c => {
                          const isSelected = (companyForm.corPrimaria || '#84CC16').toLowerCase() === c.hex.toLowerCase()
                          return (
                            <button
                              key={c.hex}
                              type="button"
                              title={c.name}
                              onClick={() => {
                                setCompanyForm(prev => ({ ...prev, corPrimaria: c.hex }))
                                applyBrandThemeColor(c.hex)
                              }}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '5px 10px',
                                borderRadius: '20px',
                                border: isSelected ? `2px solid ${c.border}` : '1px solid #cbd5e1',
                                background: isSelected ? '#ffffff' : '#f8fafc',
                                boxShadow: isSelected ? `0 0 0 2px ${c.hex}40` : 'none',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              <span style={{
                                width: '13px',
                                height: '13px',
                                borderRadius: '50%',
                                backgroundColor: c.hex,
                                display: 'inline-block'
                              }} />
                              <span style={{ fontSize: '11px', fontWeight: isSelected ? 700 : 500, color: isSelected ? '#0f172a' : '#475569' }}>
                                {c.name.split(' (')[0]}
                              </span>
                            </button>
                          )
                        })}

                        {/* Seletor Customizado Nativo */}
                        <label style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 10px',
                          borderRadius: '20px',
                          border: '1px dashed #94a3b8',
                          background: '#fff',
                          cursor: 'pointer',
                          fontSize: '11px',
                          color: '#475569',
                          fontWeight: 600
                        }}>
                          <input
                            type="color"
                            value={companyForm.corPrimaria || '#84CC16'}
                            onChange={e => {
                              const val = e.target.value
                              setCompanyForm(prev => ({ ...prev, corPrimaria: val }))
                              applyBrandThemeColor(val)
                            }}
                            style={{ width: '16px', height: '16px', border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                          />
                          <span>Outra cor...</span>
                        </label>
                      </div>
                    </div>

                    <div className="ck-form-grid">
                      <div className="ck-field">
                        <label>Texto Alternativo da Logo (SEO & Acessibilidade)</label>
                        <input
                          className="input-field"
                          value={companyForm.logoAlt || ''}
                          onChange={e => setCompanyForm({ ...companyForm, logoAlt: e.target.value })}
                          placeholder="Ex: Minha Loja - Variedades e Tecnologia"
                        />
                      </div>
                      <div className="ck-field">
                        <label>Caminho ou URL do Favicon (Ícone do Navegador)</label>
                        <input
                          className="input-field"
                          value={companyForm.favicon || ''}
                          onChange={e => setCompanyForm({ ...companyForm, favicon: e.target.value })}
                          placeholder="/favicon.jpg"
                        />
                      </div>
                      <div className="ck-field ck-field-full">
                        <label>Descrição Curta da Empresa (Meta Description & SEO)</label>
                        <textarea
                          className="input-field"
                          rows={2}
                          value={companyForm.descricaoCurta || ''}
                          onChange={e => setCompanyForm({ ...companyForm, descricaoCurta: e.target.value })}
                          placeholder="Breve resumo da loja exibido nas buscas do Google e no rodapé."
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Ações de Salvamento */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: 'var(--space-4)' }}>
                  <button
                    type="submit"
                    className="btn btn-primary btn-lg"
                    disabled={isSavingCompany}
                    style={{ minWidth: '220px' }}
                  >
                    {isSavingCompany ? (
                      <>
                        <Loader2 size={16} className="spin" />
                        <span>Salvando e Atualizando Loja...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={18} />
                        <span>Salvar Dados da Empresa</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Mercado Pago Payments Configuration & History */}
          {tab === 'payments' && (
            <AdminPaymentsSection />
          )}

          {/* Mercado Livre Products & Account Integration */}
          {tab === 'mercadolivre' && (
            <AdminMercadoLivreSection />
          )}

          {/* Security & Password Tab */}
          {tab === 'security' && (
            <div className="adm-security-tab" style={{ width: '100%' }}>
              <AdminSectionHeader
                icon={KeyRound}
                iconColor="#16a34a"
                iconBg="rgba(22, 163, 74, 0.12)"
                title="Segurança & Credenciais de Acesso"
                badge={<span className="badge badge-dark" style={{ fontSize: '11px', fontWeight: 700 }}>Acesso Restrito</span>}
                description="Gerenciamento de credenciais administrativas, integridade de sessões e auditoria do painel."
              />

              <div className="adm-sec-card" style={{ width: '100%', boxSizing: 'border-box' }}>
                <div className="adm-sec-header">
                  <KeyRound size={24} className="adm-sec-icon" />
                  <div>
                    <h3>Alteração de Senha de Administrador</h3>
                    <p>Atualize a senha de acesso para manter a segurança do seu painel e dados.</p>
                  </div>
                </div>

                <form className="adm-sec-form" onSubmit={handlePasswordChangeSubmit} style={{ maxWidth: '600px' }}>
                  <div className="ck-field">
                    <label>Senha Atual</label>
                    <input
                      type="password"
                      className="input-field"
                      placeholder="Digite a senha atual"
                      value={passForm.current}
                      onChange={e => setPassForm({ ...passForm, current: e.target.value })}
                    />
                  </div>
                  <div className="ck-field">
                    <label>Nova Senha (mínimo 6 caracteres)</label>
                    <input
                      type="password"
                      className="input-field"
                      placeholder="Nova senha segura"
                      value={passForm.newPass}
                      onChange={e => setPassForm({ ...passForm, newPass: e.target.value })}
                    />
                  </div>
                  <div className="ck-field">
                    <label>Confirmar Nova Senha</label>
                    <input
                      type="password"
                      className="input-field"
                      placeholder="Repita a nova senha"
                      value={passForm.confirm}
                      onChange={e => setPassForm({ ...passForm, confirm: e.target.value })}
                    />
                  </div>

                  {passError && (
                    <div className="adm-sec-alert error">
                      <AlertCircle size={16} />
                      <span>{passError}</span>
                    </div>
                  )}

                  {passSuccess && (
                    <div className="adm-sec-alert success">
                      <CheckCircle2 size={16} />
                      <span>{passSuccess}</span>
                    </div>
                  )}

                  <button type="submit" className="btn btn-primary" style={{ marginTop: 'var(--space-2)' }}>
                    <Lock size={16} />
                    Salvar Nova Senha
                  </button>
                </form>
              </div>

              {/* Security info card */}
              <div className="adm-sec-card" style={{ marginTop: 'var(--space-4)' }}>
                <div className="adm-sec-header">
                  <Shield size={24} className="adm-sec-icon" />
                  <div>
                    <h3>Status da Conta</h3>
                    <p>Detalhes e auditoria de segurança da sessão ativa.</p>
                  </div>
                </div>
                <div className="adm-sec-info-grid">
                  <div>
                    <span className="adm-sec-label">Administrador:</span>
                    <strong>{adminConfig.name}</strong>
                  </div>
                  <div>
                    <span className="adm-sec-label">E-mail Principal:</span>
                    <strong>{adminConfig.email}</strong>
                  </div>
                  <div>
                    <span className="adm-sec-label">Perfil de Acesso:</span>
                    <span className="badge badge-lime">{adminConfig.role}</span>
                  </div>
                  <div>
                    <span className="adm-sec-label">Proteção Ativa:</span>
                    <span className="badge badge-lime">Rate-limiting + Criptografia</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* =========================================================
            MODAL COMPLETO DE EDIÇÃO DE PRODUTO
           ========================================================= */}
        {editingProduct && (
          <div className="overlay" style={{ zIndex: 1100 }}>
            <div className="modal modal-lg adm-edit-modal">
              <div className="adm-edit-modal-header">
                <div>
                  <span className="badge badge-lime" style={{ marginBottom: 6 }}>Modo Edição Completa</span>
                  <h2>Editar: {editingProduct.name}</h2>
                </div>
                <button
                  type="button"
                  className="adm-edit-close-btn"
                  onClick={(e) => {
                    e.stopPropagation()
                    setEditingProduct(null)
                  }}
                  title="Fechar Modo Edição"
                  aria-label="Fechar Modo Edição"
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleSaveEdit} className="adm-edit-modal-form">
                <div className="adm-edit-modal-body">
                  {/* 1. Informações Básicas */}
                <div className="adm-editor-section">
                  <h4 className="adm-section-title"><Package size={16} /> Dados Cadastrais</h4>
                  <div className="adm-form-grid">
                    {/* Row 1: Nome (8) + Marca (4) */}
                    <div className="adm-field adm-col-8">
                      <label>Nome do Produto *</label>
                      <input
                        className="input-field"
                        value={editingProduct.name}
                        onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })}
                        required
                      />
                    </div>
                    <div className="adm-field adm-col-4">
                      <label>Marca / Fabricante *</label>
                      <input
                        className="input-field"
                        list="brand-suggestions-list"
                        value={editingProduct.brand}
                        onChange={e => setEditingProduct({ ...editingProduct, brand: e.target.value })}
                        placeholder="Selecione ou digite a marca..."
                        autoComplete="off"
                        required
                      />
                    </div>

                    {/* Row 2: Categoria (4) + Modelo (4) + P/N (4) */}
                    <div className="adm-field adm-col-4">
                      <label>Categoria / Departamento *</label>
                      <select
                        className="input-field"
                        value={editingProduct.category}
                        onChange={e => setEditingProduct({ ...editingProduct, category: e.target.value })}
                      >
                        <option>Eletrônicos & Tecnologia</option>
                        <option>Informática & Periféricos</option>
                        <option>Escritório & Suprimentos</option>
                        <option>Casa & Utilidades</option>
                        <option>Ferramentas & Acessórios</option>
                        <option>Hardware</option>
                        <option>Periféricos</option>
                        <option>Monitores</option>
                        <option>Notebooks</option>
                        <option>Redes</option>
                        <option>Acessórios</option>
                        <option>Outros</option>
                      </select>
                    </div>
                    <div className="adm-field adm-col-4">
                      <label>Modelo do Produto</label>
                      <input
                        className="input-field"
                        value={editingProduct.model || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, model: e.target.value })}
                        placeholder="Ex: MI42S, Inspiron 15"
                      />
                    </div>
                    <div className="adm-field adm-col-4">
                      <label>Part Number (P/N) / MPN</label>
                      <input
                        className="input-field"
                        value={editingProduct.partNumber || editingProduct.mpn || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, partNumber: e.target.value, mpn: e.target.value })}
                        placeholder="Ex: 946521503, MK270"
                      />
                    </div>

                    {/* Row 3: EAN-13 (4) + NCM (3) + Estoque (2) + Peso (3) */}
                    <div className="adm-field adm-col-4">
                      <label>Código EAN-13 / Barras</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input-field"
                          value={editingProduct.ean || ''}
                          onChange={e => setEditingProduct({ ...editingProduct, ean: e.target.value })}
                          placeholder="7891234567890"
                          style={{ flex: 1 }}
                        />
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ height: 38, padding: '0 10px', flexShrink: 0 }}
                          onClick={() => {
                            const autoEan = generateValidEan13('789')
                            setEditingProduct({ ...editingProduct, ean: autoEan })
                            showToast(`Código EAN-13 gerado: ${autoEan} 🎲`)
                          }}
                          title="Gerar novo código de barras EAN-13"
                        >
                          <Sparkles size={14} /> Gerar
                        </button>
                      </div>
                    </div>
                    <div className="adm-field adm-col-3">
                      <label>Classificação Fiscal (NCM)</label>
                      <input
                        className="input-field"
                        value={editingProduct.ncm || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, ncm: e.target.value })}
                        placeholder="Ex: 8516.50.00"
                      />
                    </div>
                    <div className="adm-field adm-col-2">
                      <label>Estoque *</label>
                      <input
                        className="input-field"
                        type="number"
                        min="0"
                        value={editingProduct.stock}
                        onChange={e => setEditingProduct({ ...editingProduct, stock: e.target.value })}
                        required
                      />
                    </div>
                    <div className="adm-field adm-col-3">
                      <label>Peso Estimado</label>
                      <input
                        className="input-field"
                        value={editingProduct.weight || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, weight: e.target.value })}
                        placeholder="Ex: 14.500 kg ou 450g"
                      />
                    </div>

                    {/* Row 4: Dimensões (5) + Destaque (7) */}
                    <div className="adm-field adm-col-5">
                      <label>Dimensões (CxLxA)</label>
                      <input
                        className="input-field"
                        value={editingProduct.dimensions || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, dimensions: e.target.value })}
                        placeholder="Ex: 54x32x42 cm"
                      />
                    </div>
                    <div className="adm-col-7">
                      <label className="adm-checkbox-card">
                        <input
                          type="checkbox"
                          checked={editingProduct.featured || false}
                          onChange={e => setEditingProduct({ ...editingProduct, featured: e.target.checked })}
                        />
                        <span>⭐ Produto em Destaque na Vitrine Principal</span>
                      </label>
                    </div>
                  </div>
                </div>

                {/* 2. Preços & Custos */}
                <div className="adm-editor-section">
                  <div className="adm-section-header-flex">
                    <h4 className="adm-section-title"><DollarSign size={16} /> Precificação & Custos</h4>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        const calculated = calcSellPrice(editingProduct.costPrice, editingProduct.taxRate, editingProduct.marginRate)
                        const calculatedOriginal = calcCommercialOriginalPrice(calculated)
                        setEditingProduct({
                          ...editingProduct,
                          price: calculated,
                          originalPrice: calculatedOriginal
                        })
                        showToast(`Preço recalculado para R$ ${calculated.toFixed(2).replace('.', ',')}`)
                      }}
                      title="Recalcular Preço de Venda com base no Custo, Alíquota e Margem"
                    >
                      <RefreshCw size={14} /> Recalcular Preço
                    </button>
                  </div>
                  <div className="adm-form-grid">
                    {/* Row 1: Custo (3) + Alíquota (3) + Margem (3) + Preço Venda (3) */}
                    <div className="adm-field adm-col-3">
                      <label>Preço de Custo (R$) *</label>
                      <input
                        className="input-field"
                        type="number"
                        step="0.01"
                        value={editingProduct.costPrice}
                        onChange={e => handleEditCostChange(e.target.value)}
                        required
                      />
                    </div>
                    <div className="adm-field adm-col-3">
                      <label>
                        <span>Alíquota / Impostos (%)</span>
                        <span className="badge badge-lime" style={{ fontSize: 10, padding: '1px 6px' }}>Padrão: {globalTaxRate}%</span>
                      </label>
                      <input
                        className="input-field"
                        type="number"
                        step="0.1"
                        value={editingProduct.taxRate || 0}
                        onChange={e => handleEditTaxChange(e.target.value)}
                      />
                    </div>
                    <div className="adm-field adm-col-3">
                      <label>Margem de Lucro (%)</label>
                      <input
                        className="input-field"
                        type="number"
                        step="0.1"
                        value={editingProduct.marginRate || 0}
                        onChange={e => handleEditMarginChange(e.target.value)}
                      />
                    </div>
                    <div className="adm-field adm-col-3">
                      <label>Preço de Venda Final (R$) *</label>
                      <input
                        className="input-field"
                        type="number"
                        step="0.01"
                        value={editingProduct.price}
                        onChange={e => setEditingProduct({ ...editingProduct, price: e.target.value })}
                        required
                      />
                    </div>

                    {/* Row 2: Preço De (4) + Lucro Unitário / Margem (8) */}
                    <div className="adm-field adm-col-4">
                      <label>Preço "De" Riscado (R$)</label>
                      <input
                        className="input-field"
                        type="number"
                        step="0.01"
                        value={editingProduct.originalPrice || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, originalPrice: e.target.value })}
                        placeholder="Opcional: preço antigo"
                      />
                    </div>
                    <div className="adm-field adm-col-8">
                      <label>Rentabilidade & Lucro Unitário Estimado</label>
                      <div className="adm-profit-badge">
                        <div className="adm-profit-item">
                          <span className="adm-profit-label">Margem Bruta:</span>
                          <span className="adm-profit-val text-success">
                            + R$ {Math.max(0, (parseFloat(editingProduct.price) || 0) - (parseFloat(editingProduct.costPrice) || 0)).toFixed(2).replace('.', ',')}
                          </span>
                        </div>
                        {parseFloat(editingProduct.costPrice) > 0 && parseFloat(editingProduct.price) > 0 && (
                          <div className="adm-profit-item">
                            <span className="adm-profit-label">Markup Real:</span>
                            <span className="adm-profit-val">
                              {(((parseFloat(editingProduct.price) / parseFloat(editingProduct.costPrice)) - 1) * 100).toFixed(1)}%
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. Descrição */}
                <div className="adm-editor-section">
                  <h4 className="adm-section-title"><Layers size={16} /> Descrição Detalhada</h4>
                  <div className="ck-field">
                    <textarea
                      className="input-field"
                      rows={4}
                      value={editingProduct.description || ''}
                      onChange={e => setEditingProduct({ ...editingProduct, description: e.target.value })}
                      placeholder="Descrição técnica e comercial do produto..."
                      style={{ resize: 'vertical' }}
                    />
                  </div>
                </div>

                {/* 4. Fotos / Imagens */}
                <div className="adm-editor-section">
                  <div className="adm-section-header-flex">
                    <h4 className="adm-section-title"><ImageIcon size={16} /> Fotos do Produto (URLs)</h4>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ color: 'var(--lime-dark)', borderColor: 'rgba(132, 204, 22, 0.5)', background: 'var(--lime-glow)', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
                        onClick={() => handleOpenImageSearch('edit')}
                      >
                        <Search size={14} /> Buscar Fotos na Web
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setEditingProduct({ ...editingProduct, images: [...editingProduct.images, ''] })}
                      >
                        <Plus size={14} /> Adicionar Manual
                      </button>
                    </div>
                  </div>

                  <div className="adm-images-list">
                    {editingProduct.images.map((img, idx) => (
                      <div key={idx} className="adm-image-row">
                        <input
                          type="text"
                          className="input-field"
                          placeholder="URL da imagem (ex: https://...)"
                          value={img}
                          onChange={e => {
                            const updated = [...editingProduct.images]
                            updated[idx] = e.target.value
                            setEditingProduct({ ...editingProduct, images: updated })
                          }}
                        />
                        {img && (
                          <img src={img} alt="Preview" referrerPolicy="no-referrer" className="adm-img-preview" />
                        )}
                        {editingProduct.images.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ color: 'var(--red)' }}
                            onClick={() => {
                              const updated = editingProduct.images.filter((_, i) => i !== idx)
                              setEditingProduct({ ...editingProduct, images: updated })
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 5. Ficha Técnica */}
                <div className="adm-editor-section">
                  <div className="adm-section-header-flex">
                    <h4 className="adm-section-title"><Sliders size={16} /> Ficha Técnica / Especificações</h4>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setEditingProduct({
                        ...editingProduct,
                        specs: [...(editingProduct.specs || []), { label: '', value: '' }]
                      })}
                    >
                      <Plus size={14} /> Adicionar Atributo
                    </button>
                  </div>

                  <div className="adm-specs-list">
                    {(editingProduct.specs || []).map((spec, idx) => (
                      <div key={idx} className="adm-spec-edit-row">
                        <input
                          type="text"
                          className="input-field"
                          placeholder="Atributo (ex: Conectividade)"
                          value={spec.label}
                          onChange={e => {
                            const updated = [...editingProduct.specs]
                            updated[idx].label = e.target.value
                            setEditingProduct({ ...editingProduct, specs: updated })
                          }}
                        />
                        <input
                          type="text"
                          className="input-field"
                          placeholder="Valor (ex: USB-C, Wi-Fi 6)"
                          value={spec.value}
                          onChange={e => {
                            const updated = [...editingProduct.specs]
                            updated[idx].value = e.target.value
                            setEditingProduct({ ...editingProduct, specs: updated })
                          }}
                        />
                        {editingProduct.specs.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ color: 'var(--red)' }}
                            onClick={() => {
                              const updated = editingProduct.specs.filter((_, i) => i !== idx)
                              setEditingProduct({ ...editingProduct, specs: updated })
                            }}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 6. SEO & Divulgação no Google (Shopping / Merchant) */}
                <div className="adm-editor-section" style={{ background: 'var(--dark-50)', border: '1px solid var(--dark-200)', borderRadius: 12, padding: 16 }}>
                  <h4 className="adm-section-title"><Globe size={16} /> SEO & Divulgação no Google (Shopping / Merchant)</h4>
                  <div className="adm-form-grid" style={{ marginTop: 12 }}>
                    <div className="ck-field adm-col-6">
                      <label>Slug da URL (URL Amigável):</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ex: teclado-gamer-rgb-infodesk"
                        value={editingProduct.slug || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, slug: slugify(e.target.value) })}
                      />
                      <small style={{ color: 'var(--dark-400)', fontSize: 11 }}>Identificador único para a URL pública do produto</small>
                    </div>

                    <div className="ck-field adm-col-6">
                      <label>Palavra-Chave Principal:</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ex: teclado gamer mecânico"
                        value={editingProduct.primary_keyword || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, primary_keyword: e.target.value })}
                      />
                    </div>

                    <div className="ck-field adm-col-6">
                      <label>Título SEO (&lt;title&gt;):</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Título otimizado para o Google"
                        value={editingProduct.seo_title || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, seo_title: e.target.value })}
                      />
                    </div>

                    <div className="ck-field adm-col-6">
                      <label>Texto Alternativo da Foto (Alt Text):</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Descrição da foto para Google Imagens e Acessibilidade"
                        value={editingProduct.image_alt || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, image_alt: e.target.value })}
                      />
                    </div>

                    <div className="ck-field adm-col-6">
                      <label>Part Number / MPN do Fabricante:</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ex: KB-RGB-01"
                        value={editingProduct.mpn || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, mpn: e.target.value })}
                      />
                    </div>

                    <div className="ck-field adm-col-6">
                      <label>Categoria do Google Shopping:</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ex: Eletrônicos > Computadores > Periféricos"
                        value={editingProduct.google_category || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, google_category: e.target.value })}
                      />
                    </div>

                    <div className="ck-field adm-col-12">
                      <label>Meta Description SEO:</label>
                      <textarea
                        className="input-field"
                        rows={2}
                        placeholder="Resumo que aparecerá nos resultados de busca do Google (140-160 caracteres)"
                        value={editingProduct.seo_description || ''}
                        onChange={e => setEditingProduct({ ...editingProduct, seo_description: e.target.value })}
                        maxLength={160}
                      />
                    </div>

                    <div className="adm-seo-toggles-grid">
                      <label className={`adm-toggle-card ${editingProduct.is_anchor ? 'active-amber' : ''}`}>
                        <input
                          type="checkbox"
                          checked={editingProduct.is_anchor || false}
                          onChange={e => setEditingProduct({ ...editingProduct, is_anchor: e.target.checked })}
                          style={{ accentColor: 'var(--amber)' }}
                        />
                        <div className="adm-toggle-card-info">
                          <div className="adm-toggle-card-title">
                            <Star size={15} style={{ color: 'var(--amber)' }} />
                            <span>Produto-Âncora</span>
                          </div>
                          <p className="adm-toggle-card-desc">Destaque prioritário de SEO no Google</p>
                        </div>
                      </label>

                      <label className={`adm-toggle-card ${editingProduct.weekly_offer ? 'active-red' : ''}`}>
                        <input
                          type="checkbox"
                          checked={editingProduct.weekly_offer || false}
                          onChange={e => setEditingProduct({ ...editingProduct, weekly_offer: e.target.checked })}
                          style={{ accentColor: 'var(--red)' }}
                        />
                        <div className="adm-toggle-card-info">
                          <div className="adm-toggle-card-title">
                            <Flame size={15} style={{ color: 'var(--red)' }} />
                            <span>Oferta da Semana</span>
                          </div>
                          <p className="adm-toggle-card-desc">Selo de promoção ativa na vitrine</p>
                        </div>
                      </label>

                      <label className={`adm-toggle-card ${editingProduct.merchant_include !== false ? 'active-green' : ''}`}>
                        <input
                          type="checkbox"
                          checked={editingProduct.merchant_include !== false}
                          onChange={e => setEditingProduct({ ...editingProduct, merchant_include: e.target.checked })}
                          style={{ accentColor: 'var(--lime-dark)' }}
                        />
                        <div className="adm-toggle-card-info">
                          <div className="adm-toggle-card-title">
                            <ShoppingBag size={15} style={{ color: 'var(--lime-dark)' }} />
                            <span>Google Shopping</span>
                          </div>
                          <p className="adm-toggle-card-desc">Incluir no feed do Google Merchant</p>
                        </div>
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Modal Footer Actions - Fixo/Flutuante no rodapé */}
              <div className="adm-edit-modal-footer">
                  <button
                    type="button"
                    className="btn btn-delete"
                    onClick={() => {
                      const target = editingProduct
                      setEditingProduct(null)
                      setProductToDelete(target)
                    }}
                  >
                    <Trash2 size={15} /> Excluir Produto
                  </button>
                  <button
                    type="button"
                    className="btn btn-cancel"
                    onClick={() => setEditingProduct(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="btn btn-save"
                  >
                    <CheckCircle2 size={16} /> Salvar Todas as Alterações
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* =========================================================
            MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE PRODUTO
           ========================================================= */}
        {productToDelete && (
          <div className="overlay" style={{ zIndex: 1200 }}>
            <div className="modal" style={{ maxWidth: 440, textAlign: 'center', padding: 'var(--space-6)' }}>
              <div style={{
                width: 56,
                height: 56,
                borderRadius: '50%',
                background: 'rgba(239, 68, 68, 0.1)',
                color: 'var(--red)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto var(--space-4)'
              }}>
                <Trash2 size={28} />
              </div>
              <h3 style={{ marginBottom: 'var(--space-2)' }}>Excluir Produto?</h3>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--dark-600)', marginBottom: 'var(--space-5)', lineHeight: 1.5 }}>
                Tem certeza que deseja remover <strong>"{productToDelete.name}"</strong> do catálogo e do banco de dados? Esta ação não pode ser desfeita.
              </p>
              <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ height: 38, padding: '0 18px', fontSize: 13, borderRadius: 'var(--radius-md)' }}
                  disabled={isDeleting}
                  onClick={() => setProductToDelete(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={isDeleting}
                  style={{ background: 'var(--red)', color: '#fff', border: 'none', height: 38, padding: '0 18px', fontSize: 13, borderRadius: 'var(--radius-md)', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onClick={async () => {
                    setIsDeleting(true)
                    try {
                      const target = productToDelete
                      setProductToDelete(null)
                      await deleteProduct(target.id, target.ean, target.name)
                    } finally {
                      setIsDeleting(false)
                    }
                  }}
                >
                  <Trash2 size={15} /> Sim, Excluir Produto
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================
            MODAL DE BUSCA INTELIGENTE DE FOTOS NA WEB
           ========================================================= */}
        {showImageSearchModal && (
          <div className="overlay" style={{ zIndex: 1300 }}>
            <div className="modal" style={{ maxWidth: 680, width: '95%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--dark-200)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--white)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--lime-glow)', color: 'var(--lime-dark)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Search size={18} />
                  </div>
                  <div>
                    <h3 style={{ fontSize: 16, margin: 0, fontWeight: 700 }}>Buscar Fotos do Produto na Web</h3>
                    <p style={{ fontSize: 12, color: 'var(--dark-500)', margin: 0 }}>Fotos reais capturadas diretamente de catálogos online</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowImageSearchModal(false)}
                >
                  <X size={18} />
                </button>
              </div>

              <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--dark-200)', background: 'var(--dark-50)' }}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleExecuteImageSearch(imageSearchQuery)
                  }}
                  style={{ display: 'flex', gap: 8 }}
                >
                  <input
                    type="text"
                    className="input-field"
                    style={{ flex: 1, height: 38 }}
                    placeholder="Ex: Impressora Termica Elgin L42 Pro..."
                    value={imageSearchQuery}
                    onChange={e => setImageSearchQuery(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    style={{ height: 38, padding: '0 18px', fontSize: 13, gap: 6, display: 'inline-flex', alignItems: 'center' }}
                    disabled={isSearchingImages}
                  >
                    {isSearchingImages ? <Loader2 size={16} className="spin" /> : <Search size={16} />}
                    Buscar
                  </button>
                </form>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
                {isSearchingImages ? (
                  <div style={{ textAlign: 'center', padding: '50px 20px', color: 'var(--dark-500)' }}>
                    <Loader2 size={36} className="spin" style={{ margin: '0 auto 14px', color: 'var(--lime-dark)' }} />
                    <p style={{ fontWeight: 600, fontSize: 14, margin: '0 0 4px' }}>Buscando fotos em alta resolução...</p>
                    <small style={{ color: 'var(--dark-400)' }}>Pesquisando em catálogos e sites de e-commerce</small>
                  </div>
                ) : imageSearchResults.length > 0 ? (
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--dark-600)', marginBottom: 12, fontWeight: 500 }}>
                      Clique em <strong>✓ Foto Principal</strong> para definir como imagem principal do produto:
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14 }}>
                      {imageSearchResults.map((imgUrl, i) => (
                        <div
                          key={i}
                          style={{
                            border: '1.5px solid var(--dark-200)',
                            borderRadius: 10,
                            overflow: 'hidden',
                            background: '#fff',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
                          }}
                        >
                          <div style={{ height: 140, padding: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', position: 'relative' }}>
                            <img
                              src={imgUrl}
                              alt={`Opção ${i + 1}`}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                              onError={(e) => {
                                e.target.style.opacity = '0.3'
                              }}
                            />
                          </div>
                          <div style={{ padding: 10, borderTop: '1px solid var(--dark-200)', display: 'flex', flexDirection: 'column', gap: 6, background: '#fff' }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ width: '100%', height: 32, fontSize: 12 }}
                              onClick={() => handleApplyFoundImage(imgUrl, true)}
                            >
                              ✓ Foto Principal
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ width: '100%', height: 28, fontSize: 11 }}
                              onClick={() => handleApplyFoundImage(imgUrl, false)}
                            >
                              + Adicionar à Galeria
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--dark-400)' }}>
                    <ImageIcon size={44} style={{ margin: '0 auto 12px', opacity: 0.4 }} />
                    <p style={{ margin: 0, fontWeight: 600, fontSize: 14 }}>Nenhuma foto carregada ainda</p>
                    <small>Digite o nome do produto ou modelo acima e clique em <strong>Buscar</strong> para localizar fotos reais na web.</small>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}


        {orderToEditTracking && (
          <div className="overlay" style={{ zIndex: 1200 }}>
            <div className="modal" style={{ maxWidth: 440, padding: 'var(--space-6)' }}>
              <div style={{
                width: 48,
                height: 48,
                borderRadius: '50%',
                background: 'rgba(234, 179, 8, 0.1)',
                color: '#b45309',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto var(--space-4)'
              }}>
                <Truck size={24} />
              </div>
              <h3 style={{ textAlign: 'center', marginBottom: 'var(--space-2)' }}>Código de Rastreamento</h3>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--dark-600)', textAlign: 'center', marginBottom: 'var(--space-4)' }}>
                Vincule o código dos Correios ao pedido <strong>#{orderToEditTracking.id}</strong> para que o cliente acompanhe a entrega em tempo real.
              </p>

              <form onSubmit={async (e) => {
                e.preventDefault()
                const code = trackingCodeInput.trim().toUpperCase()
                await updateOrderStatus(orderToEditTracking.id, orderToEditTracking.status, code)
                showToast(code ? `Código ${code} vinculado ao pedido #${orderToEditTracking.id}! 🚚` : 'Código de rastreio removido.')
                setOrderToEditTracking(null)
              }}>
                <div style={{ marginBottom: 'var(--space-4)' }}>
                  <label style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--dark-700)', marginBottom: 6 }}>
                    Código do Objeto (ex: AA123456789BR)
                  </label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="AA123456789BR"
                    value={trackingCodeInput}
                    autoFocus
                    maxLength={13}
                    style={{ textTransform: 'uppercase', fontFamily: 'monospace', letterSpacing: '1px', fontWeight: 600 }}
                    onChange={e => setTrackingCodeInput(e.target.value.toUpperCase())}
                  />
                </div>

                <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setOrderToEditTracking(null)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                  >
                    Salvar Rastreio
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* =========================================================
            MODAL DE IMPRESSÃO DE ETIQUETA DE CÓDIGO DE BARRAS
           ========================================================= */}
        {labelProduct && (
          <div className="overlay" style={{ zIndex: 650 }}>
            <div className="modal" style={{ maxWidth: 460 }}>
              <button className="modal-close" onClick={() => setLabelProduct(null)}>
                <X size={20} />
              </button>
              <div style={{ padding: 'var(--space-6)', textAlign: 'center' }}>
                <div className="badge badge-lime" style={{ marginBottom: 6 }}>
                  <Printer size={12} /> Impressão de Etiquetas
                </div>
                <h3 style={{ marginBottom: 4 }}>Etiqueta de Código de Barras</h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--dark-500)', marginBottom: 'var(--space-4)' }}>
                  Padrão para gôndola, caixa ou impressora térmica (60x40mm).
                </p>

                <BarcodeLabel
                  product={labelProduct}
                  ean={labelProduct.ean || generateValidEan13('789')}
                  price={labelProduct.price}
                />

                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setLabelProduct(null)}
                  style={{ marginTop: 'var(--space-4)', width: '100%' }}
                >
                  Fechar Janela
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================
            MODAL DE IMPRESSÃO DE ETIQUETA E DECLARAÇÃO DOS CORREIOS
           ========================================================= */}
        {labelOrderToPrint && (
          <ShippingLabelModal
            order={labelOrderToPrint}
            onClose={() => setLabelOrderToPrint(null)}
          />
        )}

        {/* Modal de Impressão em Lote de Etiquetas */}
        {batchOrdersToPrint && batchOrdersToPrint.length > 0 && (
          <BatchShippingLabelModal
            orders={batchOrdersToPrint}
            onClose={() => setBatchOrdersToPrint([])}
          />
        )}

        {/* Modal do Assistente de Configuração Rápida (Setup Wizard) */}
        {showSetupWizard && (
          <SetupWizardModal
            onClose={() => setShowSetupWizard(false)}
          />
        )}

        {/* Lista de sugestões de marcas para autocompletar */}
        <datalist id="brand-suggestions-list">
          {existingBrands.map(brand => (
            <option key={brand} value={brand} />
          ))}
        </datalist>

        <style>{`
          .modal-close {
            position: absolute; top: var(--space-4); right: var(--space-4); z-index: 10;
            width: 36px; height: 36px; border-radius: var(--radius-full);
            background: var(--dark-100); border: none; cursor: pointer;
            display: flex; align-items: center; justify-content: center;
            color: var(--dark-600); transition: all var(--transition-fast);
          }
          .modal-close:hover { background: var(--dark-200); color: var(--dark-900); }
          .adm-header {
            display: flex; align-items: center; justify-content: space-between;
            padding: var(--space-5) var(--space-6); border-bottom: 1px solid var(--dark-100);
          }
          .adm-header-title { display: flex; flex-direction: column; gap: 4px; }
          .adm-header h2 { font-size: var(--text-xl); }
          .adm-user-badge {
            display: flex; align-items: center; gap: 6px;
            font-size: var(--text-xs); color: var(--dark-500); font-weight: 500;
          }
          .adm-shield-icon { color: var(--lime-dark); }
          .adm-user-email { color: var(--dark-400); }
          .adm-header-actions { display: flex; gap: var(--space-2); }
          .adm-tabs {
            display: flex; gap: 2px; padding: 0 var(--space-3);
            border-bottom: 1px solid var(--dark-100); overflow-x: auto;
            scrollbar-width: none;
          }
          .adm-tabs::-webkit-scrollbar {
            display: none;
          }
          .adm-tab {
            display: flex; align-items: center; gap: 5px;
            padding: 10px 8px; font-size: 0.8125rem; font-weight: 500;
            color: var(--dark-500); border-bottom: 2px solid transparent;
            transition: all var(--transition-fast); cursor: pointer; background: none; border-top: none; border-left: none; border-right: none;
            white-space: nowrap; flex-shrink: 0;
          }
          .adm-tab:hover { color: var(--dark-800); }
          .adm-tab.active { color: var(--lime-dark); border-bottom-color: var(--lime); }
          .adm-body { padding: var(--space-6); overflow-y: auto; max-height: 65vh; }
          .adm-stat-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--space-4); }
          @media (min-width: 768px) { .adm-stat-grid { grid-template-columns: repeat(4, 1fr); } }
          .adm-stat {
            display: flex; align-items: center; gap: var(--space-3);
            padding: var(--space-4); background: var(--dark-50);
            border-radius: var(--radius-xl); border-left: 4px solid var(--accent, var(--lime));
          }
          .adm-stat svg { color: var(--accent, var(--lime)); }
          .adm-stat-value { display: block; font-size: var(--text-xl); font-weight: 800; font-family: var(--font-display); }
          .adm-stat-label { font-size: var(--text-xs); color: var(--dark-500); }
          
          /* Products Tab */
          .adm-products-bar {
            display: flex; justify-content: space-between; align-items: center; gap: var(--space-3);
            margin-bottom: var(--space-4); flex-wrap: wrap;
          }
          .adm-search-input-wrap {
            position: relative; flex: 1; min-width: 260px;
          }
          .adm-search-icon {
            position: absolute; left: 14px; top: 50%; transform: translateY(-50%);
            color: var(--dark-400); pointer-events: none;
          }
          .adm-search-input-wrap .input-field {
            padding-left: 40px;
          }
          .adm-table-wrap { overflow-x: auto; }
          .adm-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
          .adm-table th {
            text-align: left; padding: var(--space-3); font-weight: 600;
            color: var(--dark-500); font-size: var(--text-xs); text-transform: uppercase;
            letter-spacing: 0.05em; border-bottom: 2px solid var(--dark-200);
          }
          .adm-table td { padding: var(--space-3); border-bottom: 1px solid var(--dark-100); vertical-align: middle; }
          .adm-auto-price {
            padding: var(--space-3) var(--space-4); background: var(--lime-glow);
            border-radius: var(--radius-lg); font-weight: 800; font-size: var(--text-lg);
            color: var(--lime-dark); font-family: var(--font-display);
          }

          /* Editor Sections */
          .adm-editor-form { display: flex; flex-direction: column; gap: var(--space-5); }
          .adm-editor-header h3 { font-size: var(--text-lg); margin-bottom: 2px; }
          .adm-editor-header p { font-size: var(--text-xs); color: var(--dark-500); }
          .adm-editor-grid { display: flex; flex-direction: column; gap: var(--space-5); }
          .adm-company-two-col {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: var(--space-4);
          }
          @media (max-width: 960px) {
            .adm-company-two-col {
              grid-template-columns: 1fr;
            }
          }
          .adm-form-grid {
            display: grid;
            grid-template-columns: repeat(12, 1fr);
            gap: 10px 12px;
          }
          .adm-col-12 { grid-column: span 12; }
          .adm-col-8 { grid-column: span 8; }
          .adm-col-7 { grid-column: span 7; }
          .adm-col-6 { grid-column: span 6; }
          .adm-col-5 { grid-column: span 5; }
          .adm-col-4 { grid-column: span 4; }
          .adm-col-3 { grid-column: span 3; }
          .adm-col-2 { grid-column: span 2; }
          .adm-col-1 { grid-column: span 1; }
          @media (max-width: 960px) {
            .adm-col-3 { grid-column: span 6; }
            .adm-col-2 { grid-column: span 6; }
            .adm-col-5 { grid-column: span 12; }
            .adm-col-7 { grid-column: span 12; }
          }
          @media (max-width: 768px) {
            .adm-col-12, .adm-col-8, .adm-col-7, .adm-col-6, .adm-col-5, .adm-col-4, .adm-col-3, .adm-col-2, .adm-col-1 { grid-column: span 12; }
          }
          .adm-field {
            display: flex;
            flex-direction: column;
            gap: 3px;
          }
          .adm-field label {
            font-size: 11px;
            font-weight: 600;
            color: var(--dark-600);
            display: flex;
            align-items: center;
            justify-content: space-between;
            line-height: 1.2;
          }
          .adm-field .input-field {
            padding: 8px 12px;
            font-size: var(--text-sm);
            height: 38px;
          }
          .adm-field textarea.input-field {
            height: auto;
          }
          .adm-checkbox-card {
            display: flex;
            align-items: center;
            gap: 10px;
            height: 38px;
            margin-top: 18px;
            padding: 0 14px;
            background: var(--white);
            border: 1px dashed var(--dark-300);
            border-radius: var(--radius-md);
            cursor: pointer;
            user-select: none;
            transition: all var(--transition-fast);
          }
          .adm-checkbox-card:hover {
            border-color: var(--primary);
            background: var(--primary-50, rgba(14, 165, 233, 0.04));
          }
          .adm-checkbox-card input[type="checkbox"] {
            width: 16px;
            height: 16px;
            accent-color: var(--primary);
            cursor: pointer;
            margin: 0;
          }
          .adm-checkbox-card span {
            font-size: 12px;
            font-weight: 600;
            color: var(--dark-700);
          }
          .adm-profit-badge {
            display: flex;
            align-items: center;
            gap: 16px;
            height: 38px;
            padding: 0 14px;
            background: var(--lime-glow);
            border: 1px solid rgba(132, 204, 22, 0.35);
            border-radius: var(--radius-md);
          }
          .adm-profit-item {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 12px;
          }
          .adm-profit-label {
            color: var(--dark-600);
            font-weight: 500;
          }
          .adm-profit-val {
            font-weight: 700;
            font-family: var(--font-display);
            font-size: 13px;
          }
          .adm-seo-toggles-grid {
            grid-column: span 12;
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 12px;
            margin-top: 6px;
          }
          @media (max-width: 900px) {
            .adm-seo-toggles-grid {
              grid-template-columns: 1fr;
            }
          }
          .adm-toggle-card {
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 12px 14px;
            background: var(--white);
            border: 1.5px solid var(--dark-200);
            border-radius: var(--radius-lg);
            cursor: pointer;
            user-select: none;
            transition: all var(--transition-fast);
          }
          .adm-toggle-card:hover {
            border-color: var(--dark-300);
            background: var(--dark-50);
          }
          .adm-toggle-card input[type="checkbox"] {
            width: 18px;
            height: 18px;
            cursor: pointer;
            flex-shrink: 0;
            margin: 0;
          }
          .adm-toggle-card.active-amber {
            border-color: rgba(245, 158, 11, 0.5);
            background: rgba(245, 158, 11, 0.06);
          }
          .adm-toggle-card.active-red {
            border-color: rgba(239, 68, 68, 0.5);
            background: rgba(239, 68, 68, 0.06);
          }
          .adm-toggle-card.active-green {
            border-color: rgba(34, 197, 94, 0.5);
            background: rgba(34, 197, 94, 0.06);
          }
          .adm-toggle-card-info {
            display: flex;
            flex-direction: column;
            gap: 2px;
          }
          .adm-toggle-card-title {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 13px;
            font-weight: 700;
            color: var(--dark-800);
          }
          .adm-toggle-card-desc {
            font-size: 11px;
            color: var(--dark-500);
            margin: 0;
            line-height: 1.2;
          }
          .adm-editor-section {
            padding: 16px 20px; background: var(--dark-50);
            border-radius: var(--radius-xl); border: 1px solid var(--dark-200);
            display: flex; flex-direction: column; gap: var(--space-3);
          }
          .adm-section-title {
            display: flex; align-items: center; gap: 8px;
            font-size: var(--text-sm); color: var(--dark-800); font-weight: 700;
          }
          .adm-section-header-flex {
            display: flex; justify-content: space-between; align-items: center;
          }
          .adm-images-list, .adm-specs-list {
            display: flex; flex-direction: column; gap: 8px;
          }
          .adm-image-row, .adm-spec-edit-row {
            display: flex; align-items: center; gap: 8px;
          }
          .adm-image-row .input-field { flex: 1; }
          .adm-img-preview {
            width: 42px; height: 42px; border-radius: var(--radius-md);
            object-fit: contain; background: #ffffff; border: 1px solid var(--dark-200); padding: 2px; flex-shrink: 0;
          }
          .adm-spec-edit-row .input-field { flex: 1; }
          .adm-editor-actions { display: flex; justify-content: flex-end; margin-top: var(--space-3); }

          /* Edit Modal */
          .adm-edit-modal {
            position: relative;
            max-height: 90vh;
            display: flex;
            flex-direction: column;
            overflow: hidden !important;
            border-radius: var(--radius-2xl);
            background: var(--white);
          }
          .adm-edit-modal-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            padding: var(--space-5) var(--space-6);
            border-bottom: 1px solid var(--dark-100);
            gap: var(--space-4);
            flex-shrink: 0;
            background: var(--white);
            z-index: 10;
          }
          .adm-edit-modal-header h2 { font-size: var(--text-lg); }
          .adm-edit-close-btn {
            position: static;
            width: 38px;
            height: 38px;
            border-radius: var(--radius-full);
            background: var(--dark-100);
            border: 1px solid var(--dark-200);
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            color: var(--dark-600);
            transition: all var(--transition-fast);
            flex-shrink: 0;
          }
          .adm-edit-close-btn:hover {
            background: var(--dark-200);
            color: var(--dark-950);
            transform: scale(1.06);
          }
          .adm-edit-modal-form {
            display: flex;
            flex-direction: column;
            flex: 1;
            min-height: 0;
            overflow: hidden;
          }
          .adm-edit-modal-body {
            padding: var(--space-6);
            overflow-y: auto;
            flex: 1;
            min-height: 0;
            display: flex;
            flex-direction: column;
            gap: var(--space-5);
            scroll-behavior: smooth;
          }
          .adm-edit-modal-footer {
            flex-shrink: 0;
            display: flex;
            justify-content: flex-end;
            align-items: center;
            gap: 10px;
            padding: 12px 24px;
            border-top: 1px solid var(--dark-200);
            background: var(--white);
            box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.05);
            z-index: 20;
          }
          .adm-edit-modal-footer .btn {
            height: 38px;
            padding: 0 16px;
            font-size: 13px;
            font-weight: 600;
            border-radius: var(--radius-md);
            display: inline-flex;
            align-items: center;
            gap: 6px;
            transition: all var(--transition-fast);
          }
          .adm-edit-modal-footer .btn-save {
            padding: 0 20px;
            background: linear-gradient(135deg, var(--lime), var(--lime-dark));
            color: var(--dark-950);
            border: none;
            box-shadow: 0 2px 8px rgba(132, 204, 22, 0.25);
          }
          .adm-edit-modal-footer .btn-save:hover {
            box-shadow: 0 4px 14px rgba(132, 204, 22, 0.35);
            transform: translateY(-1px);
          }
          .adm-edit-modal-footer .btn-cancel {
            border: 1px solid var(--dark-300);
            color: var(--dark-700);
            background: var(--white);
          }
          .adm-edit-modal-footer .btn-cancel:hover {
            background: var(--dark-50);
            border-color: var(--dark-400);
            color: var(--dark-900);
          }
          .adm-edit-modal-footer .btn-delete {
            color: var(--red);
            border: 1px solid rgba(239, 68, 68, 0.35);
            background: rgba(239, 68, 68, 0.04);
            margin-right: auto;
          }
          .adm-edit-modal-footer .btn-delete:hover {
            background: rgba(239, 68, 68, 0.1);
            border-color: var(--red);
          }

          /* Security Tab */
          .adm-security-tab { display: flex; flex-direction: column; gap: var(--space-4); }
          .adm-sec-card {
            padding: var(--space-5); background: var(--dark-50); border-radius: var(--radius-xl);
            border: 1px solid var(--dark-200);
          }
          .adm-sec-header {
            display: flex; align-items: flex-start; gap: var(--space-3); margin-bottom: var(--space-4);
          }
          .adm-sec-icon { color: var(--lime-dark); flex-shrink: 0; margin-top: 2px; }
          .adm-sec-header h3 { font-size: var(--text-base); margin-bottom: 2px; }
          .adm-sec-header p { font-size: var(--text-xs); color: var(--dark-500); }
          .adm-sec-form { display: flex; flex-direction: column; gap: var(--space-3); max-width: 480px; }
          .adm-sec-alert {
            display: flex; align-items: center; gap: 8px; padding: var(--space-2) var(--space-3);
            border-radius: var(--radius-md); font-size: var(--text-xs); font-weight: 600;
          }
          .adm-sec-alert.error { background: var(--red-glow); color: var(--red); }
          .adm-sec-alert.success { background: var(--lime-glow); color: var(--lime-dark); }
          .adm-sec-info-grid {
            display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-4);
            font-size: var(--text-sm); padding-top: var(--space-2);
          }
          /* Tax Card Styles */
          .adm-tax-card {
            background: var(--white);
            border: 1.5px solid var(--lime);
            border-radius: var(--radius-xl);
            padding: var(--space-5);
            box-shadow: 0 4px 12px var(--lime-glow);
            display: flex;
            flex-direction: column;
            gap: var(--space-4);
          }
          .adm-tax-header {
            display: flex;
            align-items: center;
            gap: var(--space-3);
          }
          .adm-tax-icon-wrap {
            width: 40px;
            height: 40px;
            border-radius: var(--radius-lg);
            background: var(--lime-glow);
            color: var(--lime-dark);
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
          }
          .adm-tax-control {
            display: flex;
            flex-direction: column;
            gap: var(--space-2);
          }
          .adm-tax-field-flex {
            display: flex;
            align-items: center;
            gap: var(--space-3);
            flex-wrap: wrap;
          }
          .adm-tax-helper-text {
            font-size: var(--text-xs);
            color: var(--dark-500);
            line-height: 1.5;
            background: var(--dark-50);
            padding: var(--space-2) var(--space-3);
            border-radius: var(--radius-md);
            border: 1px solid var(--dark-100);
          }
        `}</style>
      </div>
    </div>
  )
}
