    (() => {
      "use strict";
      const STORAGE_KEY = "ledgerly-customer-desk-v3";
      const LEGACY_STORAGE_KEYS = ["ledgerly-customer-desk-v2", "ledgerly-customer-desk-v1"];
      const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const DAY_MS = 24 * 60 * 60 * 1000;
      const RECYCLE_RETENTION_MS = 60 * DAY_MS;
      const today = new Date();
      const dateOffset = (days) => {
        const date = new Date();
        date.setDate(date.getDate() + days);
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${date.getFullYear()}-${month}-${day}`;
      };
      const nextMonthlyDueDate = (referenceDate = new Date()) => {
        let year = referenceDate.getFullYear();
        let month = referenceDate.getMonth();
        const daysUntilDue = (Date.UTC(year, month, 28) - Date.UTC(year, month, referenceDate.getDate())) / DAY_MS;
        if (daysUntilDue < 7) {
          month += 1;
          if (month === 12) {
            year += 1;
            month = 0;
          }
        }
        return `${year}-${String(month + 1).padStart(2, "0")}-28`;
      };
      const initialState = {
        customers: [],
        purchases: [],
        activities: [],
        recycleBin: []
      };
      let storageLoadError = false;
      const loadState = () => {
        try {
          let saved = localStorage.getItem(STORAGE_KEY);
          let dataVersion = STORAGE_KEY;
          if (!saved) {
            for (const key of LEGACY_STORAGE_KEYS) {
              const legacySaved = localStorage.getItem(key);
              if (legacySaved) {
                saved = legacySaved;
                dataVersion = key;
                break;
              }
            }
            if (!saved) return structuredClone(initialState);
          }
          const parsed = JSON.parse(saved);
          if (!parsed || !Array.isArray(parsed.customers) || !Array.isArray(parsed.activities)) throw new Error("Saved customer data has an invalid format.");
          if (parsed.recycleBin !== undefined && !Array.isArray(parsed.recycleBin)) throw new Error("Saved recycle bin data has an invalid format.");
          const purchases = (Array.isArray(parsed.purchases) ? parsed.purchases : []).map((purchase) => ({
            ...purchase,
            amountPaid: Number.isFinite(Number(purchase.amountPaid)) ? Number(purchase.amountPaid) : 0
          }));
          if (dataVersion !== STORAGE_KEY) {
            parsed.activities
              .filter((activity) => activity.type === "payment")
              .sort((a, b) => a.date.localeCompare(b.date))
              .forEach((payment) => {
                let remaining = Number(payment.amount) || 0;
                purchases
                  .filter((purchase) => purchase.customerId === payment.customerId)
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .forEach((purchase) => {
                    const unapplied = Math.max(0, Number(purchase.amount) - purchase.amountPaid);
                    const applied = Math.min(remaining, unapplied);
                    purchase.amountPaid += applied;
                    remaining -= applied;
                  });
              });
          }
          return { ...initialState, ...parsed, purchases, recycleBin: parsed.recycleBin || [] };
        } catch (error) {
          console.error("Could not load customer records:", error);
          storageLoadError = true;
          return structuredClone(initialState);
        }
      };
      const browserState = loadState();
      let state = browserState;
      const linkPurchasesToActivities = () => {
        const linkedPurchases = new Set(state.activities.filter((activity) => activity.purchaseId).map((activity) => activity.purchaseId));
        let changed = false;
        state.activities.filter((activity) => activity.type === "purchase" && !activity.purchaseId).forEach((activity) => {
          const matches = state.purchases.filter((item) =>
            !linkedPurchases.has(item.id) && item.customerId === activity.customerId &&
            item.date === activity.date && Number(item.amount) === Number(activity.amount)
          );
          const purchase = matches.find((item) => activity.note?.startsWith(`Purchased: ${item.items.join(", ")}`)) || matches[0];
          if (purchase) {
            activity.purchaseId = purchase.id;
            linkedPurchases.add(purchase.id);
            changed = true;
          }
        });
        return changed;
      };
      const purchasesLinked = linkPurchasesToActivities();
      const managementParams = new URLSearchParams(window.location.search);
      const requestedManagementView = managementParams.get("view");
      const requestedCustomerId = managementParams.get("customerId");
      const requestedOrdersFilter = ["needs-attention", "unfulfilled", "price-needed", "completed"].includes(managementParams.get("orderFilter"))
        ? managementParams.get("orderFilter")
        : "all";
      const managementView = document.body.dataset.page === "management" &&
        ["customers", "outstanding", "overdue", "payments-month", "payments-week", "activities", "customer-activities", "customer-ratings", "orders", "recycle-bin"].includes(requestedManagementView)
        ? requestedManagementView
        : "all";
      if (managementView !== "all") document.body.classList.add(`management-view-${managementView}`);
      let activeView = document.body.dataset.page === "management" ? "activity" : "overview";
      let customerSort = "name-asc";
      let toastTimer;
      let recycleBinCleanupTimer;
      const $ = (selector) => document.querySelector(selector);
      const sidebarToggleButton = $("#sidebar-toggle");
      if (sidebarToggleButton) {
        const SIDEBAR_STORAGE_KEY = "ethereal-sidebar-collapsed";
        if (window.matchMedia("(min-width: 761px)").matches) {
          try {
            if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true") {
              document.body.classList.add("sidebar-collapsed");
            }
          } catch (error) {
            console.warn("Could not restore the sidebar preference:", error);
          }
        }
        const updateSidebarToggle = () => {
          const expanded = !document.body.classList.contains("sidebar-collapsed");
          const label = expanded ? "Collapse sidebar" : "Expand sidebar";
          sidebarToggleButton.setAttribute("aria-expanded", String(expanded));
          sidebarToggleButton.setAttribute("aria-label", label);
          sidebarToggleButton.title = label;
        };
        sidebarToggleButton.addEventListener("click", () => {
          document.body.classList.toggle("sidebar-collapsed");
          if (window.matchMedia("(min-width: 761px)").matches) {
            try {
              localStorage.setItem(SIDEBAR_STORAGE_KEY, String(document.body.classList.contains("sidebar-collapsed")));
            } catch (error) {
              console.warn("Could not save the sidebar preference:", error);
            }
          }
          updateSidebarToggle();
        });
        updateSidebarToggle();
      }
      const recordActivityButton = $("#customer-record-activity");
      const customerShareReportButton = $("#customer-share-statement");
      const customerAppreciationShareButton = $("#customer-appreciation-share");
      const formatMoney = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(value || 0);
      const COMPANY_DETAILS = {
        name: "ETHEREAL COLLECTIONS",
        whatsapp: "08038037266",
        email: "etherealcollections25@gmail.com"
      };
      const companyContactText = () =>
        `${COMPANY_DETAILS.name}\nWhatsApp: ${COMPANY_DETAILS.whatsapp}\nEmail: ${COMPANY_DETAILS.email}`;
      const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
      const initials = (name) => name.split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase();
      const avatarColor = (customer) => {
        let hash = 0;
        for (const character of String(customer.id || customer.name || "")) {
          hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
        }
        return hash % 8;
      };
      const customerAvatar = (customer, sizeClass = "") =>
        `<span class="customer-avatar${sizeClass ? ` ${sizeClass}` : ""}" data-color="${avatarColor(customer)}" aria-hidden="true">${escapeHTML(initials(customer.name))}</span>`;
      const customerHeadingMarkup = (customer, label, avatarSize = "customer-avatar-heading") =>
        `<span class="customer-heading-with-avatar">${customerAvatar(customer, avatarSize)}<span>${escapeHTML(label)}</span></span>`;
      const customerIdentity = (customer, showContact = false, addActivity = false) => `
        <div class="customer-cell">
          ${customerAvatar(customer)}
          <div class="customer-identity-copy">
            <a class="customer-name customer-name-link" href="${customerActivityUrl(customer.id)}" aria-label="View all activity for ${escapeHTML(customer.name)}">${escapeHTML(customer.name)}</a>
            ${addActivity ? `<button class="customer-activity-add" type="button" data-add-activity="${escapeHTML(customer.id)}" aria-label="Add activity for ${escapeHTML(customer.name)}">＋ Add activity</button>` : ""}
            ${showContact ? `<div class="customer-meta">${customer.phone ? `Phone: ${escapeHTML(customer.phone)}` : "No phone"}${customer.email ? ` · ${escapeHTML(customer.email)}` : ""}</div>` : ""}
          </div>
        </div>`;
      const customerActivityUrl = (id) => `management.html?view=customer-activities&customerId=${escapeHTML(encodeURIComponent(id))}`;
      const recycleBinEntryByCustomerId = (id) => state.recycleBin.find((entry) => entry.customer.id === id);
      const shortDate = (value) => {
        if (!value) return "—";
        const date = new Date(`${value}T12:00:00`);
        return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      };
      const setLocalStatus = (message, status) => {
        const indicator = $("#local-status");
        if (!indicator) return;
        indicator.textContent = message;
        indicator.dataset.status = status;
      };
      const createBackupPayload = (snapshot, exportedAt) =>
        window.EtherealBackupCore.createBackupPayload(snapshot, exportedAt);
      const saveState = (promptForActivityCustomerId = "") => {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          setLocalStatus("Saved locally", "saved");
          if (promptForActivityCustomerId) {
            window.setTimeout(() => {
              if (customerById(promptForActivityCustomerId)) logActivity(promptForActivityCustomerId);
            }, 0);
          }
          return true;
        } catch (error) {
          console.error("Could not save customer records locally:", error);
          setLocalStatus("Save failed", "error");
          showToast("Could not save records in this browser.");
          return false;
        }
      };
      const purgeExpiredRecycleBin = () => {
        const now = Date.now();
        const recycleBin = state.recycleBin.filter((entry) => {
          const deletedAt = Date.parse(entry.deletedAt);
          return !Number.isFinite(deletedAt) || now < deletedAt + RECYCLE_RETENTION_MS;
        });
        if (recycleBin.length === state.recycleBin.length) return;
        const previousState = state;
        state = { ...state, recycleBin };
        if (!saveState()) state = previousState;
      };
      const showToast = (message) => {
        const toast = $("#toast");
        toast.textContent = message;
        toast.classList.add("show");
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2600);
      };
      const customerById = (id) => state.customers.find((customer) => customer.id === id);
      const purchaseForActivity = (activity) => state.purchases.find((purchase) => purchase.id === activity.purchaseId);
      const purchaseItemCount = (purchase) => {
        if (Array.isArray(purchase?.itemDetails) && purchase.itemDetails.length) return purchase.itemDetails.length;
        if (Array.isArray(purchase?.items) && purchase.items.length) return purchase.items.length;
        return 0;
      };
      const orderItemCount = (order) => {
        const linkedPurchase = purchaseForActivity(order);
        if (linkedPurchase) return purchaseItemCount(linkedPurchase);
        return String(order.note || "").trim() ? 1 : 0;
      };
      const orderPriceForActivity = (activity) => {
        const purchase = purchaseForActivity(activity);
        return Number(purchase ? purchase.amount : activity.price);
      };
      const calculateOrderPrice = (items) => {
        const prices = items.map((item) => String(item.price ?? "").trim());
        if (prices.every((price) => !price)) return { valid: true, total: null };
        if (prices.some((price) => !price)) return { valid: false, total: null };
        const values = prices.map(Number);
        if (values.some((price) => !Number.isFinite(price) || price < 0)) return { valid: false, total: null };
        const total = values.reduce((sum, price) => sum + Math.round(price * 100), 0) / 100;
        return total > 0 ? { valid: true, total } : { valid: false, total: null };
      };
      const orderPaid = (activity) => {
        const purchase = purchaseForActivity(activity);
        const amount = Number(purchase ? purchase.amountPaid || 0 : activity.amount || 0);
        return Number.isFinite(amount) ? Math.max(0, amount) : 0;
      };
      const hasOrderPrice = (activity) => {
        const purchase = purchaseForActivity(activity);
        const itemDetails = purchase?.itemDetails;
        if (Array.isArray(itemDetails) && itemDetails.length && itemDetails.some((item) =>
          item.price === null || item.price === undefined || String(item.price).trim() === "" ||
          !Number.isFinite(Number(item.price)) || Number(item.price) < 0
        )) return false;
        return Number.isFinite(orderPriceForActivity(activity)) && orderPriceForActivity(activity) > 0;
      };
      const orderIsComplete = (activity) => activity.delivered === true && hasOrderPrice(activity);
      const orderOwing = (activity) => {
        if (!hasOrderPrice(activity)) return null;
        return Math.max(0, orderPriceForActivity(activity) - orderPaid(activity));
      };
      const syncCustomerAccount = (customerId) => {
        const customer = customerById(customerId);
        if (!customer) return;
        const purchases = state.purchases
          .filter((purchase) => purchase.customerId === customerId)
          .sort((a, b) => a.date.localeCompare(b.date) || state.purchases.indexOf(b) - state.purchases.indexOf(a));
        purchases.forEach((purchase) => { purchase.amountPaid = 0; });
        const payments = state.activities
          .filter((activity) => activity.customerId === customerId && activity.type === "payment")
          .sort((a, b) => a.date.localeCompare(b.date));
        const applyPayment = (payment, selectedPurchases) => {
          let remaining = Number(payment.amount) || 0;
          selectedPurchases.forEach((purchase) => {
            const outstanding = Math.max(0, Number(purchase.amount) - Number(purchase.amountPaid || 0));
            const applied = Math.min(remaining, outstanding);
            purchase.amountPaid += applied;
            remaining -= applied;
          });
        };
        payments.forEach((payment) => {
          const linkedPurchase = payment.purchaseId && purchases.find((purchase) => purchase.id === payment.purchaseId);
          applyPayment(payment, linkedPurchase ? [linkedPurchase] : purchases);
        });
        const totalPurchases = purchases.reduce((sum, purchase) => sum + Number(purchase.amount || 0), 0);
        const totalPayments = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
        customer.balance = Math.max(0, totalPurchases - totalPayments);
        const expectedDates = purchases
          .filter((purchase) => purchase.dueDate && customer.balance > 0)
          .map((purchase) => purchase.dueDate)
          .sort();
        if (expectedDates.length) customer.dueDate = expectedDates[0];
        else customer.dueDate = "";
        if (customer.balance === 0) customer.status = "Current";
      };
      const syncOrdersWithPurchases = () => {
        const previousState = structuredClone(state);
        let changed = false;
        state.activities
          .filter((activity) => activity.type === "order")
          .forEach((activity) => {
            if (activity.delivered === true && !hasOrderPrice(activity)) {
              activity.delivered = false;
              changed = true;
            }
            let purchase = purchaseForActivity(activity);
            if (!purchase && hasOrderPrice(activity)) {
              const purchaseId = `p-${crypto.randomUUID()}`;
              const price = orderPriceForActivity(activity);
              const amountPaid = Math.min(price, orderPaid(activity));
              purchase = {
                id: purchaseId,
                customerId: activity.customerId,
                items: [String(activity.note || "Order item")],
                itemDetails: [{ name: String(activity.note || "Order item"), price }],
                amount: price,
                amountPaid,
                date: activity.date,
                dueDate: "",
                note: "Customer order",
                source: "order"
              };
              state.purchases.unshift(purchase);
              activity.purchaseId = purchaseId;
              activity.amount = amountPaid;
              const customer = customerById(activity.customerId);
              if (customer) {
                const balance = Number(customer.balance || 0);
                customer.balance = Math.max(0, (Number.isFinite(balance) ? balance : 0) + price - amountPaid);
              }
              changed = true;
            }
            if (!purchase) return;
            const linkedPayment = state.activities.find((item) => item.type === "payment" && item.purchaseId === purchase.id);
            const amountPaid = Number(activity.amount || 0);
            if (!linkedPayment && Number.isFinite(amountPaid) && amountPaid > 0) {
              state.activities.unshift({
                id: `a-${crypto.randomUUID()}`,
                customerId: activity.customerId,
                purchaseId: purchase.id,
                type: "payment",
                amount: amountPaid,
                note: "Payment received with order",
                date: activity.date
              });
              changed = true;
            }
          });
        if (!changed) return;
        if (!saveState()) state = previousState;
      };
      const statusClass = (status) => status === "Overdue" ? "status-late" : status === "Due soon" ? "status-due" : "status-good";
      const renderMetrics = () => {
        const monthPayments = state.activities
          .filter((activity) => activity.type === "payment" && activity.date.startsWith(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`))
          .reduce((sum, activity) => sum + Number(activity.amount || 0), 0);
        const weekStart = dateOffset(-6);
        const weekEnd = dateOffset(0);
        const weekPayments = state.activities
          .filter((activity) => activity.type === "payment" && activity.date >= weekStart && activity.date <= weekEnd)
          .reduce((sum, activity) => {
            const amount = Number(activity.amount || 0);
            return sum + (Number.isFinite(amount) ? amount : 0);
          }, 0);
        const outstanding = state.customers.reduce((sum, customer) => sum + Number(customer.balance || 0), 0);
        $("#metric-customers").textContent = state.customers.length;
        $("#metric-balance").textContent = formatMoney(outstanding);
        $("#metric-payments").textContent = formatMoney(monthPayments);
        const weekPaymentsMetric = $("#metric-payments-week");
        if (weekPaymentsMetric) weekPaymentsMetric.textContent = formatMoney(weekPayments);
        $("#metric-attention").textContent = state.customers.filter((customer) => customer.status === "Overdue").length;
        const orders = state.activities.filter((activity) => activity.type === "order");
        const unfulfilledOrders = orders.filter((order) => !orderIsComplete(order)).length;
        const unpricedOrders = orders.filter((order) => !hasOrderPrice(order)).length;
        const inProgressMetric = $("#metric-orders-progress");
        const unpricedMetric = $("#metric-orders-unpriced");
        if (inProgressMetric) inProgressMetric.textContent = unfulfilledOrders;
        if (unpricedMetric) unpricedMetric.textContent = unpricedOrders;
        $("#header-outstanding").hidden = outstanding <= 0;
        $("#header-outstanding").textContent = outstanding > 0 ? `Outstanding: ${formatMoney(outstanding)}` : "";
      };
      const isFullyRepaid = (customer, purchaseTotal) => {
        const balance = Number(customer?.balance);
        return Number.isFinite(balance) && balance <= 0 && purchaseTotal > 0;
      };
      const isOwingOverMonth = (purchases) => {
        const now = new Date();
        const day = now.getDate();
        now.setDate(1);
        now.setMonth(now.getMonth() - 1);
        const lastDayOfPreviousMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        now.setDate(Math.min(day, lastDayOfPreviousMonth));
        const cutoff = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        return purchases.some((purchase) => {
          const amount = Number(purchase.amount);
          const paid = Number(purchase.amountPaid || 0);
          const purchaseDate = String(purchase.date || "").slice(0, 10);
          return Number.isFinite(amount) && Number.isFinite(paid) && amount > paid && purchaseDate && purchaseDate < cutoff;
        });
      };
      const renderCustomers = () => {
        const term = $("#customer-search").value.trim().toLowerCase();
        const status = $("#status-filter").value;
        const purchasesByCustomer = new Map();
        state.purchases.forEach((purchase) => {
          const purchases = purchasesByCustomer.get(purchase.customerId) || [];
          purchases.push(purchase);
          purchasesByCustomer.set(purchase.customerId, purchases);
        });
        const customerTotals = new Map();
        state.customers.forEach((customer) => {
          const purchases = purchasesByCustomer.get(customer.id) || [];
          const price = purchases.reduce((sum, purchase) => sum + Number(purchase.amount || 0), 0);
          const paid = state.activities
            .filter((activity) => activity.customerId === customer.id && activity.type === "payment")
            .reduce((sum, activity) => sum + Number(activity.amount || 0), 0);
          customerTotals.set(customer.id, { price, paid });
        });
        const balanceBadge = (customer) => {
          const balance = Number(customer.balance || 0);
          if (balance <= 0) return `<span class="balance-pill balance-clear">${formatMoney(balance)}</span>`;
          const aged = isOwingOverMonth(purchasesByCustomer.get(customer.id) || []);
          return `<span class="balance-pill ${aged ? "balance-aged" : "balance-owing"}" title="${aged ? "Unpaid purchase is more than one month old" : "Outstanding balance"}">${formatMoney(balance)}${aged ? '<small class="balance-age-label">Over 1 month</small>' : ""}</span>`;
        };
        let customers = state.customers.filter((customer) => {
          const purchasedItems = state.purchases
            .filter((purchase) => purchase.customerId === customer.id)
            .flatMap((purchase) => purchase.items)
            .concat(state.activities
              .filter((activity) => activity.customerId === customer.id && activity.type === "order")
              .map((activity) => activity.note || ""))
            .join(" ");
          const matchesTerm = `${customer.name} ${customer.phone || ""} ${customer.email || ""} ${purchasedItems}`.toLowerCase().includes(term);
          const hasOutstandingBalance = managementView !== "outstanding" || Number(customer.balance) > 0;
          const matchesStatus = managementView === "overdue"
            ? customer.status === "Overdue"
            : status === "all" || customer.status === status;
          return matchesTerm && hasOutstandingBalance && matchesStatus;
        });
        const [sortKey, sortDirection] = customerSort.split("-");
        const statusPriority = { "Overdue": 0, "Due soon": 1, "Current": 2 };
        customers.sort((a, b) => {
          let comparison = 0;
          if (sortKey === "name") comparison = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
          if (sortKey === "price") comparison = (customerTotals.get(a.id)?.price || 0) - (customerTotals.get(b.id)?.price || 0);
          if (sortKey === "paid") comparison = (customerTotals.get(a.id)?.paid || 0) - (customerTotals.get(b.id)?.paid || 0);
          if (sortKey === "balance") comparison = Number(a.balance || 0) - Number(b.balance || 0);
          if (sortKey === "due") comparison = (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31");
          if (sortKey === "status") comparison = (statusPriority[a.status] ?? 3) - (statusPriority[b.status] ?? 3);
          return sortDirection === "desc" ? -comparison : comparison;
        });
        $("#customer-rows").innerHTML = customers.map((customer) => `
          <tr>
            <td>${customerIdentity(customer, true, true)}</td>
            ${(() => {
              const purchases = purchasesByCustomer.get(customer.id) || [];
              const orders = state.activities.filter((activity) => activity.customerId === customer.id && activity.type === "order");
              const standalonePurchases = purchases.filter((purchase) =>
                !orders.some((order) => order.purchaseId === purchase.id)
              );
              const purchasedItemCount = standalonePurchases.reduce((sum, purchase) => sum + purchaseItemCount(purchase), 0);
              const orderedItemCount = orders.reduce((sum, order) => sum + orderItemCount(order), 0);
              const items = [...new Set([
                ...standalonePurchases.flatMap((purchase) => purchase.items),
                ...orders.map((activity) => activity.note).filter(Boolean)
              ])];
              const historyCount = purchases.length + orders.filter((activity) => !purchaseForActivity(activity)).length;
              const totalPrice = purchases.reduce((sum, purchase) => sum + Number(purchase.amount || 0), 0);
              const totalPaid = state.activities
                .filter((activity) => activity.customerId === customer.id && activity.type === "payment")
                .reduce((sum, activity) => sum + Number(activity.amount || 0), 0);
              return `<td class="items-cell"><div class="items-summary">${items.length ? escapeHTML(items.join(", ")) : "No items yet"}</div><div class="items-counts">Ordered: ${orderedItemCount} · Purchased: ${purchasedItemCount}</div><button class="history-button" type="button" data-history="${escapeHTML(customer.id)}" aria-label="View purchase history for ${escapeHTML(customer.name)}">${historyCount ? `History (${historyCount})` : "Purchase history"}</button></td>
                <td class="amount">${formatMoney(totalPrice)}</td>
                <td class="amount">${formatMoney(totalPaid)}</td>`;
            })()}
            <td class="amount">${balanceBadge(customer)}</td>
            <td>${shortDate(customer.dueDate)}</td>
            <td><span class="status ${statusClass(customer.status)}">${escapeHTML(customer.status)}</span></td>
            <td><div class="row-actions">
              <button class="row-action" type="button" data-edit-customer="${escapeHTML(customer.id)}" aria-label="Edit name for ${escapeHTML(customer.name)}" title="Edit customer name"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
              <button class="row-action" type="button" data-share-customer="${escapeHTML(customer.id)}" aria-label="Share records for ${escapeHTML(customer.name)}" title="Share customer records"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M5 14v5h14v-5"/></svg></button>
              <button class="row-action" type="button" data-payment="${escapeHTML(customer.id)}" aria-label="Record payment for ${escapeHTML(customer.name)}" title="Record payment">＋</button>
              <button class="row-action delete" type="button" data-delete-customer="${escapeHTML(customer.id)}" aria-label="Delete ${escapeHTML(customer.name)}" title="Delete customer">×</button>
            </div></td>
          </tr>`).join("");
        $("#customer-empty").style.display = customers.length ? "none" : "block";
      };
      const renderCustomerRatings = () => {
        const startInput = $("#rating-range-start");
        const endInput = $("#rating-range-end");
        if (!startInput || !endInput) return;
        const start = startInput.value;
        const end = endInput.value;
        const error = $("#rating-period-error");
        const rows = $("#customer-rating-rows");
        const empty = $("#customer-rating-empty");
        const invalidDateRange = !start || !end || start > end || end > dateOffset(0);
        error.textContent = invalidDateRange
          ? "Choose a valid date range ending today or earlier."
          : "";
        if (invalidDateRange) {
          rows.innerHTML = "";
          empty.style.display = "none";
          return;
        }

        const ratings = state.customers.map((customer) => {
          const purchases = state.purchases
            .filter((purchase) => purchase.customerId === customer.id && purchase.date && purchase.date <= end)
            .slice()
            .sort((a, b) => a.date.localeCompare(b.date) || state.purchases.indexOf(a) - state.purchases.indexOf(b));
          const inPeriod = purchases.filter((purchase) => purchase.date >= start);
          const purchaseTotal = inPeriod.reduce((sum, purchase) => {
            const amount = Number(purchase.amount);
            return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
          }, 0);
          const paidByPurchase = new Map(purchases.map((purchase) => [purchase.id, 0]));
          const payments = state.activities
            .filter((activity) => activity.customerId === customer.id && activity.type === "payment" && activity.date && activity.date <= end)
            .slice()
            .sort((a, b) => a.date.localeCompare(b.date));
          payments.forEach((payment) => {
            let remaining = Number(payment.amount);
            if (!Number.isFinite(remaining) || remaining <= 0) return;
            const linkedPurchase = payment.purchaseId && purchases.find((purchase) =>
              purchase.id === payment.purchaseId && purchase.date <= payment.date
            );
            if (payment.purchaseId && !linkedPurchase) return;
            const selectedPurchases = linkedPurchase
              ? [linkedPurchase]
              : purchases.filter((purchase) => purchase.date <= payment.date);
            selectedPurchases.forEach((purchase) => {
              const amount = Number(purchase.amount);
              const alreadyPaid = paidByPurchase.get(purchase.id) || 0;
              const outstanding = Math.max(0, (Number.isFinite(amount) ? amount : 0) - alreadyPaid);
              const applied = Math.min(remaining, outstanding);
              paidByPurchase.set(purchase.id, alreadyPaid + applied);
              remaining -= applied;
            });
          });
          const periodPaid = inPeriod.reduce((sum, purchase) => sum + (paidByPurchase.get(purchase.id) || 0), 0);
          const repaymentRate = purchaseTotal > 0 ? Math.min(100, periodPaid / purchaseTotal * 100) : null;
          const periodOwing = Math.max(0, purchaseTotal - periodPaid);
          const overdue = periodOwing > 0 && inPeriod.some((purchase) => {
            const amount = Number(purchase.amount);
            const owing = Math.max(0, (Number.isFinite(amount) ? amount : 0) - (paidByPurchase.get(purchase.id) || 0));
            return owing > 0 && purchase.dueDate && purchase.dueDate <= end;
          });
          const standing = purchaseTotal <= 0
            ? "No period purchases"
            : periodOwing <= 0.01
              ? "Clear"
              : overdue ? "Overdue" : "Watch";
          return { customer, patronage: purchaseTotal, repaymentRate, periodOwing, standing, weightedScore: null };
        });
        const patronageWeight = Number($("#rating-patronage-weight").value);
        const repaymentWeight = 100 - patronageWeight;
        const highestPatronage = ratings.reduce((highest, rating) => Math.max(highest, rating.patronage), 0);
        $("#rating-patronage-weight-value").textContent = `${patronageWeight}%`;
        $("#rating-repayment-weight-value").textContent = `${repaymentWeight}%`;
        ratings.forEach((rating) => {
          if (rating.repaymentRate === null || highestPatronage <= 0) return;
          const patronageScore = rating.patronage / highestPatronage * 100;
          rating.weightedScore = (patronageScore * patronageWeight + rating.repaymentRate * repaymentWeight) / 100;
        });
        const sort = $("#rating-sort").value;
        const standingPriority = { Clear: 0, Watch: 1, Overdue: 2, "No period purchases": 3 };
        ratings.sort((a, b) => {
          if (sort === "name-asc") return a.customer.name.localeCompare(b.customer.name, undefined, { sensitivity: "base" });
          if (sort === "standing-best" || sort === "standing-risk") {
            const comparison = standingPriority[a.standing] - standingPriority[b.standing];
            if (a.standing === "No period purchases" || b.standing === "No period purchases") return comparison;
            return sort === "standing-risk" ? -comparison : comparison;
          }
          const key = sort.startsWith("score") ? "weightedScore"
            : sort.startsWith("patronage") ? "patronage"
              : sort.startsWith("owing") ? "periodOwing" : "repaymentRate";
          const direction = sort.endsWith("desc") ? -1 : 1;
          const left = a[key];
          const right = b[key];
          if (left === null) return right === null ? 0 : 1;
          if (right === null) return -1;
          return (left - right) * direction;
        });
        rows.innerHTML = ratings.map(({ customer, patronage, repaymentRate, periodOwing, weightedScore, standing }) => {
          const standingClass = standing === "Clear" ? "clear"
            : standing === "Watch" ? "watch"
              : standing === "Overdue" ? "overdue" : "none";
          return `<tr>
            <td>${customerIdentity(customer)}</td>
            <td class="amount">${formatMoney(patronage)}</td>
            <td>${repaymentRate === null ? "—" : `${repaymentRate.toFixed(0)}%`}</td>
            <td class="amount">${formatMoney(periodOwing)}</td>
            <td class="amount">${weightedScore === null ? "—" : `${weightedScore.toFixed(0)}/100`}</td>
            <td><span class="rating-standing rating-standing-${standingClass}">${standing}</span></td>
          </tr>`;
        }).join("");
        empty.style.display = ratings.length ? "none" : "block";
      };
      const renderOrders = () => {
        const rows = $("#order-rows");
        if (!rows) return;
        const orders = state.activities.filter((activity) => activity.type === "order");
        const orderCountsByCustomer = new Map();
        orders.forEach((order) => {
          const counts = orderCountsByCustomer.get(order.customerId) || { total: 0, completed: 0 };
          counts.total += 1;
          if (orderIsComplete(order)) counts.completed += 1;
          orderCountsByCustomer.set(order.customerId, counts);
        });
        const customerFulfillment = (order) => {
          const counts = orderCountsByCustomer.get(order.customerId);
          return counts ? counts.completed / counts.total * 100 : 0;
        };
        const completedOrders = orders.filter(orderIsComplete).length;
        $("#orders-in-progress").textContent = orders.length - completedOrders;
        $("#orders-completed").textContent = completedOrders;
        $("#orders-price-needed").textContent = orders.filter((order) => !hasOrderPrice(order)).length;
        $("#orders-total-paid").textContent = formatMoney(orders.reduce((total, order) => total + orderPaid(order), 0));
        $("#orders-fulfillment-rate").textContent = orders.length
          ? `${(completedOrders / orders.length * 100).toFixed(0)}%`
          : "—";

        const statusFilter = $("#orders-status-filter").value;
        const sort = $("#orders-sort").value;
        const filteredOrders = orders
          .filter((order) => {
            if (statusFilter === "needs-attention") return !orderIsComplete(order) || !hasOrderPrice(order);
            if (statusFilter === "unfulfilled") return !orderIsComplete(order);
            if (statusFilter === "price-needed") return !hasOrderPrice(order);
            if (statusFilter === "completed") return orderIsComplete(order);
            return true;
          })
          .slice()
          .sort((a, b) => {
            let comparison = 0;
            if (sort === "in-progress") comparison = Number(orderIsComplete(a)) - Number(orderIsComplete(b));
            if (sort === "completed") comparison = Number(orderIsComplete(b)) - Number(orderIsComplete(a));
            if (sort === "paid-desc") comparison = orderPaid(b) - orderPaid(a);
            if (sort === "paid-asc") comparison = orderPaid(a) - orderPaid(b);
            if (sort === "fulfillment-desc") comparison = customerFulfillment(b) - customerFulfillment(a);
            if (sort === "fulfillment-asc") comparison = customerFulfillment(a) - customerFulfillment(b);
            return comparison || String(b.date || "").localeCompare(String(a.date || ""));
          });
        rows.innerHTML = filteredOrders.map((order) => {
          const customer = customerById(order.customerId);
          const customerName = customer
            ? customerIdentity(customer)
            : "<span>Removed customer</span>";
          const completed = orderIsComplete(order);
          const priced = hasOrderPrice(order);
          const fulfillment = customerFulfillment(order);
          return `<tr>
            <td>${customerName}</td>
            <td>${escapeHTML(order.note || "Order")}</td>
            <td>${shortDate(order.date)}</td>
            <td><label class="orders-status-menu"><select class="filter-select" data-order-status="${escapeHTML(order.id)}" aria-label="Order status for ${escapeHTML(customer ? customer.name : "removed customer")}">${priced ? "" : '<option value="price-needed" selected disabled>Price needed</option>'}<option value="on-the-way" ${priced && !completed ? "selected" : ""}>In progress</option><option value="delivered" ${completed ? "selected" : ""} ${priced ? "" : "disabled"}>Completed</option></select></label></td>
            <td class="amount">${priced ? formatMoney(orderPriceForActivity(order)) : "Price needed"}</td>
            <td class="amount">${formatMoney(orderPaid(order))}</td>
            <td>${fulfillment.toFixed(0)}%</td>
            <td><button class="activity-edit" type="button" data-edit-order="${escapeHTML(order.id)}">Edit order</button>${customer ? ` <button class="activity-delete" type="button" data-delete-order="${escapeHTML(order.id)}" aria-label="Delete order for ${escapeHTML(customer.name)}">Delete</button>` : ""}</td>
          </tr>`;
        }).join("");
        const empty = $("#orders-empty");
        empty.textContent = orders.length ? "No orders match the selected status." : "No orders recorded yet.";
        empty.style.display = filteredOrders.length ? "none" : "block";
      };
      const editCustomerName = (customerId) => {
        const customer = customerById(customerId);
        if (!customer) return;
        openModal("Edit customer name", "Update the name shown throughout this customer account.", `
          <div class="form-field full"><label for="edit-customer-name">Full name *</label><input class="form-control" id="edit-customer-name" name="name" maxlength="80" required autocomplete="name" value="${escapeHTML(customer.name)}"></div>`,
          "Save name", (data) => {
            const name = String(data.get("name") || "").trim();
            if (!name) {
              $("#form-error").textContent = "Enter a customer name.";
              $("#form-error").classList.add("visible");
              return false;
            }
            if (name === customer.name) return;
            const previousState = state;
            state = {
              ...state,
              customers: state.customers.map((item) => item.id === customerId ? { ...item, name } : item)
            };
            if (!saveState(customerId)) {
              state = previousState;
              render();
              showToast("Could not save the customer name.");
              return false;
            }
            render();
            if (managementView === "customer-activities" && requestedCustomerId === customerId) {
              const updatedCustomer = customerById(customerId);
              $("#breadcrumb-label").textContent = "Customer activity";
              $("#page-title").innerHTML = customerHeadingMarkup(updatedCustomer, `${name}'s activity`);
              $("#today-label").textContent = `Review all activity recorded for ${name}.`;
              $("#activity-panel-title").innerHTML = customerHeadingMarkup(updatedCustomer, `Activity for ${name}`, "customer-avatar-small");
            }
            showToast("Customer name updated.");
          });
      };
      const deleteCustomer = (customerId) => {
        const customer = customerById(customerId);
        if (!customer) return;
        if (!window.confirm(`Move ${customer.name} to the recycle bin? Their purchases and activity will be kept there for 60 days and can be restored during that time.`)) return;
        const deletedAt = new Date().toISOString();
        const previousState = state;
        state = {
          ...state,
          customers: state.customers.filter((item) => item.id !== customerId),
          purchases: state.purchases.filter((purchase) => purchase.customerId !== customerId),
          activities: state.activities.filter((activity) => activity.customerId !== customerId),
          recycleBin: [{
            id: `r-${crypto.randomUUID()}`,
            customer,
            purchases: state.purchases.filter((purchase) => purchase.customerId === customerId),
            activities: state.activities.filter((activity) => activity.customerId === customerId),
            deletedAt
          }, ...state.recycleBin]
        };
        if (!saveState()) {
          state = previousState;
          render();
          return;
        }
        render();
        scheduleRecycleBinCleanup();
        showToast(`${customer.name} moved to the recycle bin.`);
      };
      const renderRecycleBin = () => {
        const list = $("#recycle-bin-list");
        if (!list) return;
        const entries = state.recycleBin.slice().sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
        $("#recycle-bin-empty").hidden = entries.length > 0;
        list.innerHTML = entries.map((entry) => {
          const deletedAt = new Date(entry.deletedAt);
          const expiresAt = new Date(deletedAt.getTime() + RECYCLE_RETENTION_MS);
          const daysRemaining = Math.max(0, Math.ceil((expiresAt.getTime() - Date.now()) / DAY_MS));
          return `<div class="recycle-bin-entry">
            <div class="customer-cell">
              ${customerAvatar(entry.customer)}
              <div class="customer-identity-copy">
              <a class="recycle-bin-customer" href="${customerActivityUrl(entry.customer.id)}">${escapeHTML(entry.customer.name)}</a>
              <div class="recycle-bin-meta">Deleted ${deletedAt.toLocaleDateString()} · Removed after ${expiresAt.toLocaleDateString()} (${daysRemaining} days remaining)</div>
              </div>
            </div>
            <div class="recycle-bin-actions">
              <button class="button button-secondary" type="button" data-restore-recycle-bin="${escapeHTML(entry.id)}">Restore</button>
              <button class="button button-danger" type="button" data-delete-recycle-bin="${escapeHTML(entry.id)}">Delete permanently</button>
            </div>
          </div>`;
        }).join("");
      };
      const restoreRecycleBinCustomer = (entryId) => {
        const entry = state.recycleBin.find((item) => item.id === entryId);
        if (!entry) return;
        if (Date.now() >= Date.parse(entry.deletedAt) + RECYCLE_RETENTION_MS) {
          purgeExpiredRecycleBin();
          render();
          showToast("This customer's 60-day restore period has expired.");
          return;
        }
        if (state.customers.some((customer) => customer.id === entry.customer.id)) {
          showToast("This customer is already active and cannot be restored twice.");
          return;
        }
        const previousState = state;
        state = {
          ...state,
          customers: [...state.customers, entry.customer],
          purchases: [...state.purchases, ...entry.purchases],
          activities: [...state.activities, ...entry.activities],
          recycleBin: state.recycleBin.filter((item) => item.id !== entryId)
        };
        if (!saveState(entry.customer.id)) {
          state = previousState;
          render();
          return;
        }
        render();
        scheduleRecycleBinCleanup();
        showToast(`${entry.customer.name} restored.`);
      };
      const permanentlyDeleteRecycleBinCustomer = (entryId) => {
        const entry = state.recycleBin.find((item) => item.id === entryId);
        if (!entry) return;
        if (!window.confirm(`Permanently delete ${entry.customer.name} and all their saved purchases and activity? This cannot be undone.`)) return;
        const previousState = state;
        state = { ...state, recycleBin: state.recycleBin.filter((item) => item.id !== entryId) };
        if (!saveState()) {
          state = previousState;
          render();
          return;
        }
        render();
        scheduleRecycleBinCleanup();
        showToast(`${entry.customer.name} permanently deleted.`);
      };
      const filterActivities = (activities, dateRange = {}) => {
        const rangeStart = dateRange.rangeStart ?? $("#activity-range-start").value;
        const rangeEnd = dateRange.rangeEnd ?? $("#activity-range-end").value;
        const activityType = $("#activity-type-filter").value || "all";
        const invalidDateRange = Boolean(rangeStart && rangeEnd && rangeStart > rangeEnd);
        const filteredActivities = invalidDateRange ? [] : activities.filter((activity) => {
          const activityDate = String(activity.date || "").slice(0, 10);
          return (activityType === "all" || activity.type === activityType) &&
            (!rangeStart || activityDate >= rangeStart) &&
            (!rangeEnd || activityDate <= rangeEnd);
        });
        return { activities: filteredActivities, rangeStart, rangeEnd, activityType, invalidDateRange };
      };
      const renderActivities = () => {
        const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
        const selectedCustomer = managementView === "customer-activities" ? customerById(requestedCustomerId) : null;
        const archivedCustomerEntry = managementView === "customer-activities" && !selectedCustomer
          ? recycleBinEntryByCustomerId(requestedCustomerId)
          : null;
        const weekStart = dateOffset(-6);
        const weekEnd = dateOffset(0);
        const activities = managementView === "payments-month"
          ? state.activities.filter((activity) => activity.type === "payment" && activity.date.startsWith(monthKey))
          : managementView === "payments-week"
            ? state.activities.filter((activity) => activity.type === "payment" && activity.date >= weekStart && activity.date <= weekEnd)
          : managementView === "customer-activities"
            ? selectedCustomer
              ? state.activities.filter((activity) => activity.customerId === requestedCustomerId)
              : archivedCustomerEntry?.activities || []
          : state.activities;
        if (recordActivityButton) {
          recordActivityButton.hidden = managementView !== "customer-activities" || !selectedCustomer;
        }
        if (customerShareReportButton) {
          customerShareReportButton.hidden = managementView !== "customer-activities" || !selectedCustomer;
        }
        if (customerAppreciationShareButton) {
          const customerPurchases = selectedCustomer
            ? state.purchases.filter((purchase) => purchase.customerId === selectedCustomer.id)
            : [];
          const purchaseTotal = customerPurchases.reduce((total, purchase) => total + Number(purchase.amount || 0), 0);
          const canShareAppreciation = selectedCustomer && isFullyRepaid(selectedCustomer, purchaseTotal);
          customerAppreciationShareButton.hidden = managementView !== "customer-activities" || !selectedCustomer;
          customerAppreciationShareButton.disabled = !canShareAppreciation;
          customerAppreciationShareButton.title = !selectedCustomer
            ? "Select an active customer"
            : purchaseTotal <= 0
              ? "Available after a customer purchase is recorded"
              : canShareAppreciation
                ? "Share payment-completed thank-you card"
                : "Available after the balance is fully paid";
          customerAppreciationShareButton.setAttribute(
            "aria-label",
            selectedCustomer
              ? `Share a payment thank-you card with ${selectedCustomer.name}`
              : "Share a payment thank-you card"
          );
        }
        const editNameButton = $("#customer-edit-name");
        if (editNameButton) {
          editNameButton.hidden = managementView !== "customer-activities" || !selectedCustomer;
        }
        if (managementView === "customer-activities") {
          const customerPurchases = selectedCustomer
            ? state.purchases.filter((purchase) => purchase.customerId === requestedCustomerId)
            : archivedCustomerEntry?.purchases || [];
          const customerActivities = selectedCustomer
            ? state.activities.filter((activity) => activity.customerId === requestedCustomerId)
            : archivedCustomerEntry?.activities || [];
          const totalPurchased = customerPurchases.reduce((total, purchase) => total + Number(purchase.amount || 0), 0);
          const totalReceived = customerActivities
            .filter((activity) => activity.type === "payment")
            .reduce((total, activity) => total + Number(activity.amount || 0), 0);
          const owingCustomer = selectedCustomer || archivedCustomerEntry?.customer;
          const owingBalance = Number(owingCustomer?.balance || 0);
          const hasOwing = Number.isFinite(owingBalance) && owingBalance > 0;
          const owingOverMonth = hasOwing && isOwingOverMonth(customerPurchases);
          const owingStat = $("#customer-owing-stat");
          if (owingStat) {
            owingStat.classList.toggle("owing-active", hasOwing && !owingOverMonth);
            owingStat.classList.toggle("owing-over-month", owingOverMonth);
          }
          const owingAgeLabel = $("#customer-owing-age");
          if (owingAgeLabel) {
            owingAgeLabel.hidden = !hasOwing;
            owingAgeLabel.textContent = owingOverMonth ? "Owing for over a month" : "Owing for one month or less";
          }
          const totalOrderOwing = customerActivities
            .filter((activity) => activity.type === "order")
            .reduce((total, activity) => total + (orderOwing(activity) || 0), 0);
          $("#customer-total-purchased").textContent = selectedCustomer || archivedCustomerEntry
            ? formatMoney(totalPurchased)
            : "—";
          $("#customer-total-received").textContent = selectedCustomer || archivedCustomerEntry
            ? formatMoney(totalReceived)
            : "—";
          $("#customer-total-owing").textContent = owingCustomer
            ? formatMoney(owingCustomer.balance)
            : "—";
          $("#customer-total-order-owing").textContent = selectedCustomer || archivedCustomerEntry
            ? formatMoney(totalOrderOwing)
            : "—";
          const recordPaymentButton = $("#customer-record-payment");
          if (recordPaymentButton) {
            recordPaymentButton.hidden = !selectedCustomer || Number(selectedCustomer.balance) <= 0;
          }
        }
        const showActivityFilters = managementView === "activities" || managementView === "customer-activities";
        const activitySelection = showActivityFilters
          ? filterActivities(activities)
          : { activities, rangeStart: "", rangeEnd: "", activityType: "all", invalidDateRange: false };
        const { rangeStart, rangeEnd, activityType, invalidDateRange } = activitySelection;
        const rangeError = $("#activity-range-error");
        if (rangeError) rangeError.textContent = invalidDateRange ? "The start date must be on or before the end date." : "";
        const indicator = $("#activity-view-indicator");
        if (indicator && showActivityFilters) {
          const filtersApplied = activityType !== "all" || rangeStart || rangeEnd;
          indicator.textContent = filtersApplied
            ? `${activitySelection.activities.length} matching activities`
            : "All activity shown";
        }
        const visibleActivities = activitySelection.activities;
        const sortedItems = visibleActivities
          .slice()
          .sort((a, b) => {
            if (a.type === "reminder" && b.type !== "reminder") return 1;
            if (a.type !== "reminder" && b.type === "reminder") return -1;
            return b.date.localeCompare(a.date);
          });
        const items = sortedItems.slice(0, activeView === "activity" ? sortedItems.length : 5);
        const symbols = {
          payment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12h15m-6-6 6 6-6 6"/><path d="M5 5v14"/></svg>',
          order: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 1.9-1.5L22 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg>',
          reminder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4"/></svg>',
          note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h8l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v6h6M9 14h6m-6 4h6"/></svg>'
        };
        $("#activity-list").innerHTML = items.length ? items.map((activity) => {
          const activeCustomer = customerById(activity.customerId);
          const customer = activeCustomer || recycleBinEntryByCustomerId(activity.customerId)?.customer;
          const name = customer ? customer.name : "Removed customer";
          const customerName = customer
            ? `<span class="activity-customer-identity">${customerAvatar(customer, "customer-avatar-activity")}<a class="customer-name customer-name-link" href="${customerActivityUrl(customer.id)}" aria-label="View all activity for ${escapeHTML(name)}">${escapeHTML(name)}</a></span>`
            : `<strong>${escapeHTML(name)}</strong>`;
          const outstandingBalance = customer ? formatMoney(customer.balance) : "—";
          const editButton = activeCustomer
            ? `<button class="activity-edit" type="button" data-edit-activity="${escapeHTML(activity.id)}" aria-label="Edit activity for ${escapeHTML(name)}">Edit</button>`
            : "";
          const isOrder = activity.type === "order";
          const deleteButton = activeCustomer
            ? `<button class="activity-delete" type="button" data-delete-activity="${escapeHTML(activity.id)}" aria-label="Delete ${escapeHTML(activity.type || "activity")} for ${escapeHTML(name)}">Delete</button>`
            : "";
          const delivered = isOrder && orderIsComplete(activity);
          const priced = isOrder && hasOrderPrice(activity);
          const orderStatus = isOrder
            ? `<span class="order-status">${!priced ? "Price needed" : delivered ? "Delivered" : "Item on the way"}</span>`
            : "";
          const outstandingOrderBalance = orderOwing(activity);
          const orderMeta = isOrder
            ? `${shortDate(activity.date)} · Price: ${hasOrderPrice(activity) ? formatMoney(orderPriceForActivity(activity)) : "not recorded"} · Paid: ${formatMoney(orderPaid(activity))} · Owing: ${outstandingOrderBalance === null ? "not recorded" : formatMoney(outstandingOrderBalance)}`
            : `${shortDate(activity.date)} · Outstanding balance: ${outstandingBalance}`;
          const deliveryToggle = isOrder && activeCustomer
            ? document.body.dataset.page === "management"
              ? `<label class="order-delivery-toggle"><input type="checkbox" data-deliver-order="${escapeHTML(activity.id)}" ${delivered ? "checked" : ""} ${priced ? "" : 'disabled title="Add prices to every item before completing this order"'}>Delivered</label>`
              : `<label class="order-status-menu">Order status<select data-order-status="${escapeHTML(activity.id)}" aria-label="Order status for ${escapeHTML(name)}">${priced ? "" : '<option value="price-needed" selected disabled>Price needed</option>'}<option value="on-the-way" ${priced && !delivered ? "selected" : ""}>Item on the way</option><option value="delivered" ${delivered ? "selected" : ""} ${priced ? "" : "disabled"}>Delivered</option></select></label>`
            : "";
          const activityAmount = activity.type === "payment" || activity.type === "purchase"
            ? `<div class="activity-amount">${activity.type === "payment" ? "+" : ""}${formatMoney(activity.amount)}</div>`
            : isOrder ? `<div class="activity-amount order-amount">Paid ${formatMoney(orderPaid(activity))}</div>` : "";
          const shareButton = `<button class="activity-share" type="button" data-share-activity="${escapeHTML(activity.id)}" aria-label="Share ${escapeHTML(activity.type || "activity")} for ${escapeHTML(name)}" title="Share this activity">Share</button>`;
          return `<div class="activity-item${isOrder ? ` order-activity${delivered ? " order-delivered" : ""}` : ""}"><div class="activity-symbol ${isOrder ? "order" : activity.type === "payment" || activity.type === "purchase" ? "payment" : activity.type === "reminder" ? "reminder" : "note"}">${symbols[activity.type] || symbols.note}</div><div class="activity-copy"><div class="activity-text">${customerName} · ${isOrder ? "Order: " : ""}${escapeHTML(activity.note || "Activity logged")}${isOrder ? ` · ${orderStatus}` : ""}</div><div class="activity-meta">${orderMeta}</div></div>${activityAmount}${deliveryToggle}${shareButton}${editButton}${deleteButton}</div>`;
        }).join("") : managementView === "customer-activities"
          ? `<div class="activity-empty">${invalidDateRange ? "The start date must be on or before the end date." : activities.length ? "No activities match the selected filters." : managementView === "customer-activities" ? "No recorded activity for this customer yet." : "No recorded activity yet."}</div>`
          : '<div class="activity-empty">No activity yet. Log a customer interaction to get started.</div>';
        const viewActivityButton = $("#view-activity-button");
        if (viewActivityButton) viewActivityButton.textContent = activeView === "activity" ? "Recent only" : "View all";
      };
      const render = () => {
        renderMetrics();
        renderCustomers();
        renderCustomerRatings();
        renderOrders();
        renderActivities();
        renderRecycleBin();
      };
      const scheduleRecycleBinCleanup = () => {
        window.clearTimeout(recycleBinCleanupTimer);
        const expirations = state.recycleBin
          .map((entry) => Date.parse(entry.deletedAt) + RECYCLE_RETENTION_MS)
          .filter(Number.isFinite);
        if (!expirations.length) return;
        const nextExpiration = Math.min(...expirations);
        const delay = Math.max(0, nextExpiration - Date.now());
        recycleBinCleanupTimer = window.setTimeout(() => {
          purgeExpiredRecycleBin();
          render();
          const expiredEntriesRemain = state.recycleBin.some((entry) => {
            const deletedAt = Date.parse(entry.deletedAt);
            return Number.isFinite(deletedAt) && Date.now() >= deletedAt + RECYCLE_RETENTION_MS;
          });
          if (expiredEntriesRemain) {
            recycleBinCleanupTimer = window.setTimeout(scheduleRecycleBinCleanup, 60 * 1000);
          } else {
            scheduleRecycleBinCleanup();
          }
        }, Math.min(delay, 2147483647));
      };
      const setView = (view) => {
        activeView = view;
        document.querySelectorAll(".nav-item").forEach((item) => {
          const active = item.dataset.view === view;
          item.classList.toggle("active", active);
          if (active) item.setAttribute("aria-current", "page");
          else item.removeAttribute("aria-current");
        });
        const labels = { overview: "Overview", customers: "Customers", activity: "Activity log", credit: "Credit accounts" };
        const titles = { overview: "Customer overview", customers: "Customer directory", activity: "Activity log", credit: "Credit accounts" };
        $("#breadcrumb-label").textContent = labels[view];
        $("#page-title").textContent = titles[view];
        $("#customer-panel-title").textContent = view === "credit" ? "Credit accounts" : "Customer accounts";
        $("#activity-panel-title").textContent = view === "activity" ? "All recorded activity" : "Recent activity";
        renderActivities();
      };
      const openModal = (title, description, fields, submitLabel, onSubmit) => {
        const previouslyFocused = document.activeElement;
        $("#modal-title").textContent = title;
        $("#modal-description").textContent = description;
        $("#modal-submit").textContent = submitLabel;
        $("#modal-submit").style.display = "";
        $("#modal-cancel").textContent = "Cancel";
        $("#form-error").classList.remove("visible");
        $("#modal-fields").innerHTML = fields;
        $("#modal-backdrop").classList.add("open");
        document.body.classList.add("modal-open");
        const form = $("#modal-form");
        const clearFormError = () => $("#form-error").classList.remove("visible");
        form.oninput = clearFormError;
        form.onchange = clearFormError;
        form.onsubmit = (event) => {
          event.preventDefault();
          const formData = new FormData(form);
          const result = onSubmit(formData);
          if (result !== false) {
            $("#modal-backdrop").classList.remove("open");
            document.body.classList.remove("modal-open");
            form.reset();
            if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
          }
        };
        window.setTimeout(() => document.querySelector("#modal-fields input, #modal-fields select, #modal-fields textarea")?.focus(), 80);
      };
      const createPurchaseItemsEditor = (container, addButton, initialItems, totalInput) => {
        let required = false;
        const getRows = () => [...container.querySelectorAll(".purchase-item-row")];
        const getItems = () => getRows().map((row) => ({
          name: row.querySelector(".purchase-item-name").value,
          price: row.querySelector(".purchase-item-price").value
        }));
        const updateTotal = () => {
          const items = getItems();
          const totalCents = items.reduce((sum, item) => {
            const price = Number(item.price);
            return sum + (Number.isFinite(price) ? Math.round(price * 100) : 0);
          }, 0);
          totalInput.value = items.some((item) => item.price.trim()) ? (totalCents / 100).toFixed(2) : "";
        };
        const updateControls = () => {
          const rows = getRows();
          addButton.disabled = rows.length >= 30;
          rows.forEach((row) => {
            row.querySelector(".purchase-item-remove").disabled = rows.length === 1;
          });
        };
        const addRow = (item = {}) => {
          const suffix = `${container.id}-${crypto.randomUUID()}`;
          const row = document.createElement("div");
          row.className = "purchase-item-row";

          const nameField = document.createElement("div");
          nameField.className = "form-field";
          const nameLabel = document.createElement("label");
          nameLabel.htmlFor = `${suffix}-name`;
          nameLabel.textContent = "Item name *";
          const nameInput = document.createElement("input");
          nameInput.className = "form-control purchase-item-name";
          nameInput.id = `${suffix}-name`;
          nameInput.name = "itemName";
          nameInput.maxLength = 120;
          nameInput.placeholder = "e.g. Shoes";
          nameInput.required = required;
          nameInput.value = item.name || "";
          nameField.append(nameLabel, nameInput);

          const priceField = document.createElement("div");
          priceField.className = "form-field";
          const priceLabel = document.createElement("label");
          priceLabel.htmlFor = `${suffix}-price`;
          priceLabel.textContent = "Price (₦) *";
          const priceInput = document.createElement("input");
          priceInput.className = "form-control purchase-item-price";
          priceInput.id = `${suffix}-price`;
          priceInput.name = "itemPrice";
          priceInput.type = "number";
          priceInput.min = "0";
          priceInput.step = "0.01";
          priceInput.placeholder = "0.00";
          priceInput.required = required;
          if (item.price !== undefined && item.price !== null) priceInput.value = String(item.price);
          priceField.append(priceLabel, priceInput);

          const actions = document.createElement("div");
          actions.className = "purchase-item-actions";
          const removeButton = document.createElement("button");
          removeButton.className = "purchase-item-remove";
          removeButton.type = "button";
          removeButton.textContent = "Remove";
          removeButton.setAttribute("aria-label", `Remove item ${item.name || ""}`.trim());
          actions.append(removeButton);
          row.append(nameField, priceField, actions);
          container.append(row);

          nameInput.addEventListener("input", () => {
            removeButton.setAttribute("aria-label", `Remove item ${nameInput.value || ""}`.trim());
          });
          priceInput.addEventListener("input", updateTotal);
          removeButton.addEventListener("click", () => {
            if (getRows().length === 1) {
              nameInput.value = "";
              priceInput.value = "";
            } else {
              row.remove();
            }
            updateControls();
            updateTotal();
          });
          updateControls();
          updateTotal();
          return nameInput;
        };

        container.replaceChildren();
        initialItems.forEach((item) => addRow(item));
        if (!initialItems.length) addRow();
        addButton.addEventListener("click", () => {
          const input = addRow();
          input.focus();
        });
        return {
          getItems,
          setRequired(value, requirePrices = value) {
            required = value;
            container.querySelectorAll(".purchase-item-name").forEach((input) => { input.required = value; });
            container.querySelectorAll(".purchase-item-price").forEach((input) => { input.required = requirePrices; });
          },
          updateTotal
        };
      };
      const addCustomer = () => {
        openModal("Add customer", "Add customer details. A purchase and standalone credit are optional.", `
          <div class="form-field full"><label for="customer-name">Full name *</label><input class="form-control" id="customer-name" name="name" maxlength="80" required autocomplete="name" placeholder="e.g. Alex Morgan"></div>
          <div class="form-field full"><label for="customer-email">Email (optional)</label><input class="form-control" id="customer-email" name="email" type="email" maxlength="120" autocomplete="email" placeholder="alex@example.com"></div>
          <div class="form-field full"><label for="customer-phone">Phone number (optional)</label><input class="form-control" id="customer-phone" name="phone" type="tel" maxlength="30" autocomplete="tel" placeholder="e.g. +234 800 000 0000"></div>
          <div class="form-field full"><label for="customer-credit">Initial credit (₦) (no purchase required)</label><input class="form-control" id="customer-credit" name="credit" type="number" min="0.01" step="0.01" placeholder="0.00"></div>
          <div class="form-field full"><label for="customer-credit-deposit">Initial deposit (₦) (optional)</label><input class="form-control" id="customer-credit-deposit" name="creditDeposit" type="number" min="0" step="0.01" placeholder="0.00"></div>
          <div class="form-field full"><label for="customer-item">First item purchased (optional)</label><input class="form-control" id="customer-item" name="item" maxlength="120" placeholder="e.g. Air fryer"></div>
          <div class="form-field"><label for="customer-price">Purchase price (₦)</label><input class="form-control" id="customer-price" name="price" type="number" min="0.01" step="0.01" placeholder="0.00"></div>
          <div class="form-field"><label for="customer-paid">Initial deposit (₦) (optional)</label><input class="form-control" id="customer-paid" name="paid" type="number" min="0" step="0.01" placeholder="0.00"></div>
          <div class="form-field"><label for="customer-outstanding">Outstanding balance (₦)</label><input class="form-control" id="customer-outstanding" name="outstanding" type="text" value="₦0" readonly aria-live="polite"></div>
          <div class="form-field"><label for="customer-due">Next due date</label><input class="form-control" id="customer-due" name="dueDate" type="date" value="${nextMonthlyDueDate()}"></div>
          <div class="form-field"><label for="customer-status">Account status</label><select class="form-control" id="customer-status" name="status"><option>Current</option><option>Due soon</option><option>Overdue</option></select></div>`, "Save customer", (data) => {
          const item = String(data.get("item") || "").trim();
          const priceInput = String(data.get("price") || "").trim();
          const paidInput = String(data.get("paid") || "").trim();
          const creditInput = String(data.get("credit") || "").trim();
          const creditDepositInput = String(data.get("creditDeposit") || "").trim();
          const hasPurchase = Boolean(item || priceInput || paidInput);
          const credit = creditInput ? Number(creditInput) : 0;
          const creditDeposit = creditDepositInput ? Number(creditDepositInput) : 0;
          const price = priceInput ? Number(priceInput) : 0;
          const paid = paidInput ? Number(paidInput) : 0;
          if (creditInput && (!Number.isFinite(credit) || credit <= 0)) {
            $("#form-error").textContent = "Enter an initial credit amount greater than zero.";
            $("#form-error").classList.add("visible");
            return false;
          }
          if (creditDepositInput && (!Number.isFinite(creditDeposit) || creditDeposit < 0 || (creditInput && creditDeposit > credit))) {
            $("#form-error").textContent = "Enter an initial deposit of zero or more that does not exceed the initial credit.";
            $("#form-error").classList.add("visible");
            return false;
          }
          if (creditDepositInput && !creditInput) {
            $("#form-error").textContent = "Enter an initial credit amount when recording an initial deposit.";
            $("#form-error").classList.add("visible");
            return false;
          }
          if (hasPurchase && (!item || !priceInput || !Number.isFinite(price) || !Number.isFinite(paid) || price <= 0 || paid < 0 || paid > price)) {
            $("#form-error").textContent = "To record a purchase, provide an item and valid price; the amount paid cannot exceed the price.";
            $("#form-error").classList.add("visible");
            return false;
          }
          const customerId = `c-${crypto.randomUUID()}`;
          state.customers.unshift({
            id: customerId, name: String(data.get("name")).trim(),
            email: String(data.get("email") || "").trim(), phone: String(data.get("phone") || "").trim(),
            balance: (hasPurchase ? price - paid : 0) + (credit - creditDeposit),
            dueDate: hasPurchase ? String(data.get("dueDate") || "") : creditInput ? String(data.get("dueDate") || "") : "",
            status: (hasPurchase || creditInput) ? String(data.get("status") || "Current") : "Current"
          });
          if (creditInput) {
            const creditPurchaseId = `p-${crypto.randomUUID()}`;
            const date = dateOffset(0);
            state.purchases.unshift({
              id: creditPurchaseId, customerId, items: ["Credit"], itemDetails: [{ name: "Credit", price: credit }],
              amount: credit, amountPaid: creditDeposit, date, dueDate: String(data.get("dueDate") || ""),
              note: "Standalone credit", source: "credit"
            });
            state.activities.unshift({
              id: `a-${crypto.randomUUID()}`, customerId, type: "purchase", purchaseId: creditPurchaseId,
              amount: credit, note: "Credit added without a purchase", date
            });
            if (creditDeposit > 0) {
              state.activities.unshift({
                id: `a-${crypto.randomUUID()}`, customerId, type: "payment", purchaseId: creditPurchaseId,
                amount: creditDeposit, note: "Initial deposit received", date
              });
            }
          }
          if (hasPurchase) {
            const purchaseId = `p-${crypto.randomUUID()}`;
            const date = dateOffset(0);
            state.purchases.unshift({
              id: purchaseId, customerId, items: [item], itemDetails: [{ name: item, price }], amount: price,
              amountPaid: paid, date, dueDate: String(data.get("dueDate") || ""), note: ""
            });
            state.activities.unshift({
              id: `a-${crypto.randomUUID()}`, customerId, type: "purchase",
              purchaseId, amount: price, note: `Purchased: ${item}`, date
            });
            if (paid > 0) {
              state.activities.unshift({
                id: `a-${crypto.randomUUID()}`, customerId, type: "payment",
                purchaseId, amount: paid, note: "Initial payment received", date
              });
            }
          }
          syncCustomerAccount(customerId);
          saveState(hasPurchase || creditInput ? "" : customerId);
          render();
          showToast("Customer added.");
        });
        const updateOutstanding = () => {
          const price = Number($("#customer-price").value) || 0;
          const paid = Number($("#customer-paid").value) || 0;
          const credit = Number($("#customer-credit").value) || 0;
          const creditDeposit = Number($("#customer-credit-deposit").value) || 0;
          $("#customer-outstanding").value = formatMoney(Math.max(0, price - paid) + Math.max(0, credit - creditDeposit));
        };
        $("#customer-price").addEventListener("input", updateOutstanding);
        $("#customer-paid").addEventListener("input", updateOutstanding);
        $("#customer-credit").addEventListener("input", updateOutstanding);
        $("#customer-credit-deposit").addEventListener("input", updateOutstanding);
      };
      const deletePurchaseRecord = (customerId, purchaseId, {
        refreshHistory = true,
        confirmDeletion = true,
        successMessage = "Purchase deleted."
      } = {}) => {
        const customer = customerById(customerId);
        const purchase = state.purchases.find((item) => item.id === purchaseId && item.customerId === customerId);
        if (!customer || !purchase) return;
        const description = purchase.source === "credit"
          ? "this standalone credit"
          : `the purchase of ${purchase.items.join(", ") || "this item"}`;
        if (confirmDeletion && !window.confirm(`Delete ${description} for ${customer.name}? Its linked payments and activity will also be removed.`)) return;
        const previousState = state;
        state = {
          ...state,
          purchases: state.purchases.filter((item) => item.id !== purchaseId),
          activities: state.activities.filter((item) => item.purchaseId !== purchaseId)
        };
        syncCustomerAccount(customerId);
        if (!saveState(customerId)) {
          state = previousState;
          render();
          showToast("Could not delete the purchase.");
          return;
        }
        render();
        if (refreshHistory) showPurchaseHistory(customerId);
        if (successMessage) showToast(successMessage);
      };
      const deletePurchaseItem = (customerId, purchaseId, itemIndex) => {
        const customer = customerById(customerId);
        const purchase = state.purchases.find((item) => item.id === purchaseId && item.customerId === customerId);
        if (!customer || !purchase) return;
        if (purchase.source === "credit") return;
        const itemDetails = Array.isArray(purchase.itemDetails) && purchase.itemDetails.length
          ? purchase.itemDetails.map((item) => ({ name: String(item.name || ""), price: Number(item.price || 0) }))
          : (purchase.items || []).map((name, index) => ({
              name: String(name || ""),
              price: index === 0 ? Number(purchase.amount || 0) : 0
            }));
        const index = Number(itemIndex);
        if (!Number.isInteger(index) || index < 0 || index >= itemDetails.length) return;
        const itemName = itemDetails[index].name || "this item";
        if (!window.confirm(`Remove ${itemName} from ${customer.name}'s purchase record?`)) return;
        if (itemDetails.length === 1) {
          deletePurchaseRecord(customerId, purchaseId);
          return;
        }
        const previousState = state;
        const remainingItems = itemDetails.filter((item, itemPosition) => itemPosition !== index);
        const newAmount = remainingItems.reduce((total, item) => total + Math.round(Number(item.price || 0) * 100), 0) / 100;
        purchase.itemDetails = remainingItems;
        purchase.items = remainingItems.map((item) => item.name);
        purchase.amount = newAmount;
        purchase.amountPaid = Math.min(Number(purchase.amountPaid || 0), newAmount);
        const purchaseActivity = state.activities.find((item) => item.type === "purchase" && item.purchaseId === purchaseId);
        if (purchaseActivity) {
          purchaseActivity.amount = newAmount;
          purchaseActivity.note = `Purchased: ${purchase.items.join(", ")}${purchase.note ? ` · ${purchase.note}` : ""}`;
        }
        const linkedPayments = state.activities.filter((item) => item.type === "payment" && item.purchaseId === purchaseId);
        let remainingLinkedPayment = purchase.amountPaid;
        linkedPayments.forEach((payment) => {
          const applied = Math.min(Number(payment.amount || 0), remainingLinkedPayment);
          payment.amount = applied;
          remainingLinkedPayment -= applied;
        });
        state.activities = state.activities.filter((item) =>
          !(item.type === "payment" && item.purchaseId === purchaseId && Number(item.amount || 0) <= 0)
        );
        syncCustomerAccount(customerId);
        if (!saveState(customerId)) {
          state = previousState;
          render();
          showToast("Could not remove the item.");
          return;
        }
        render();
        showPurchaseHistory(customerId);
        showToast(`${itemName} removed from the purchase.`);
      };
      const deleteUnlinkedOrder = (customerId, activityId, refreshHistory = true) => {
        const customer = customerById(customerId);
        const activity = state.activities.find((item) => item.id === activityId && item.customerId === customerId && item.type === "order");
        if (!customer || !activity) return;
        const previousState = state;
        state = {
          ...state,
          activities: state.activities.filter((item) => item.id !== activityId)
        };
        if (!saveState(customerId)) {
          state = previousState;
          render();
          showToast("Could not delete the order.");
          return;
        }
        render();
        if (refreshHistory) showPurchaseHistory(customerId);
      };
      const deleteOrderRecord = (customerId, activityId) => {
        const activity = state.activities.find((item) =>
          item.id === activityId && item.customerId === customerId && item.type === "order"
        );
        if (!activity) return;
        const purchase = purchaseForActivity(activity);
        if (purchase) {
          deletePurchaseRecord(customerId, purchase.id, {
            refreshHistory: false,
            confirmDeletion: false,
            successMessage: ""
          });
          return;
        }
        deleteUnlinkedOrder(customerId, activityId, false);
      };
      const deleteActivityRecord = (activityId) => {
        const activity = state.activities.find((item) => item.id === activityId);
        const customer = activity && customerById(activity.customerId);
        if (!activity || !customer) return;
        if (activity.type === "purchase" && purchaseForActivity(activity)) {
          deletePurchaseRecord(customer.id, activity.purchaseId, { refreshHistory: false });
          return;
        }
        if (activity.type === "order") {
          deleteOrderRecord(customer.id, activity.id);
          return;
        }
        const label = activity.type === "payment"
          ? `the payment of ${formatMoney(activity.amount)}`
          : `this ${activity.type || "activity"}`;
        if (!window.confirm(`Delete ${label} for ${customer.name}? This cannot be undone.`)) return;
        const previousState = structuredClone(state);
        state = {
          ...state,
          activities: state.activities.filter((item) => item.id !== activity.id)
        };
        if (activity.type === "payment") syncCustomerAccount(customer.id);
        if (!saveState(customer.id)) {
          state = previousState;
          render();
          showToast("Could not delete the transaction.");
          return;
        }
        render();
        showToast("Transaction deleted.");
      };
      const showPurchaseHistory = (customerId) => {
        const customer = customerById(customerId);
        if (!customer) return;
        const purchases = state.purchases
          .filter((purchase) => purchase.customerId === customerId)
          .slice()
          .sort((a, b) => b.date.localeCompare(a.date));
        const unlinkedOrders = state.activities
          .filter((activity) => activity.customerId === customerId && activity.type === "order" && !purchaseForActivity(activity))
          .map((activity) => ({ date: activity.date, activity }));
        const history = [
          ...purchases.map((purchase) => ({ date: purchase.date, purchase })),
          ...unlinkedOrders
        ].sort((a, b) => b.date.localeCompare(a.date));
        $("#modal-title").innerHTML = `<span class="customer-heading-with-avatar">${customerAvatar(customer, "customer-avatar-modal")}<a class="customer-title-link" href="${customerActivityUrl(customer.id)}">${escapeHTML(customer.name)}</a></span> · Purchase history`;
        $("#modal-description").textContent = `${history.length} recorded ${history.length === 1 ? "purchase" : "purchases"} · ${formatMoney(customer.balance)} current balance`;
        $("#modal-fields").innerHTML = history.length
          ? `<div class="purchase-history">${history.map((record) => {
              if (!record.purchase) {
                const activity = record.activity;
                return `<article class="purchase-record">
                  <div class="purchase-record-top"><span class="purchase-record-date">${shortDate(activity.date)}</span><span class="purchase-record-date">Price not recorded</span></div>
                  <div class="purchase-record-items">${escapeHTML(activity.note || "Order item")}</div>
                  <div class="activity-meta">Paid ${formatMoney(orderPaid(activity))} · ${orderOwing(activity) === null ? "Outstanding not recorded" : `Outstanding ${formatMoney(orderOwing(activity))}`}</div>
                  <button class="activity-edit purchase-record-edit" type="button" data-edit-record-activity="${escapeHTML(activity.id)}">Edit order</button>
                  <button class="purchase-record-delete" type="button" data-delete-unlinked-order="${escapeHTML(activity.id)}" aria-label="Delete order ${escapeHTML(activity.note || "record")}">Delete order</button>
                </article>`;
              }
              const purchase = record.purchase;
              const purchaseActivity = state.activities.find((item) =>
                item.purchaseId === purchase.id && (item.type === "purchase" || item.type === "order")
              );
              const editButton = purchaseActivity
                ? `<button class="activity-edit purchase-record-edit" type="button" data-edit-record-activity="${escapeHTML(purchaseActivity.id)}">${purchaseActivity.type === "order" ? "Edit order" : "Edit purchase"}</button>`
                : "";
              const itemDetails = purchase.source === "credit"
                ? []
                : Array.isArray(purchase.itemDetails) && purchase.itemDetails.length
                  ? purchase.itemDetails
                  : (purchase.items || []).map((name, index) => ({
                      name,
                      price: index === 0 ? Number(purchase.amount || 0) : 0
                    }));
              const items = purchase.source === "credit"
                ? `<div>Standalone credit · ${formatMoney(purchase.amount)}</div>`
                : itemDetails.map((item, index) => `
                    <div class="purchase-item-record">
                      <span>${escapeHTML(item.name)} · ${formatMoney(item.price)}</span>
                      <button class="purchase-record-delete purchase-item-delete" type="button"
                        data-delete-purchase-item="${escapeHTML(purchase.id)}"
                        data-purchase-customer="${escapeHTML(customerId)}"
                        data-item-index="${index}"
                        aria-label="Remove ${escapeHTML(item.name)}">Remove</button>
                    </div>`).join("");
              return `<article class="purchase-record">
                <div class="purchase-record-top"><span class="purchase-record-date">${shortDate(purchase.date)}</span><span class="purchase-record-amount">${formatMoney(purchase.amount)}</span></div>
                <div class="purchase-record-items">${items}</div>
                <div class="activity-meta">Paid ${formatMoney(purchase.amountPaid)} · Outstanding ${formatMoney(Math.max(0, purchase.amount - purchase.amountPaid))}</div>
                ${purchase.dueDate ? `<div class="activity-meta">Expected final payment: ${shortDate(purchase.dueDate)}</div>` : ""}
                ${purchase.note ? `<div class="activity-meta">${escapeHTML(purchase.note)}</div>` : ""}
                ${editButton}
                <button class="purchase-record-delete" type="button" data-delete-purchase="${escapeHTML(purchase.id)}" data-purchase-customer="${escapeHTML(customerId)}" aria-label="Delete ${escapeHTML(purchase.source === "credit" ? "standalone credit" : "purchase")}">Delete ${purchase.source === "credit" ? "credit" : "purchase"}</button>
              </article>`;
            }).join("")}</div>`
          : '<div class="purchase-history-empty">No purchases recorded for this customer yet.</div>';
        $("#form-error").classList.remove("visible");
        $("#modal-submit").style.display = "none";
        $("#modal-cancel").textContent = "Close";
        $("#modal-form").onsubmit = (event) => {
          event.preventDefault();
          $("#modal-backdrop").classList.remove("open");
        };
        $("#modal-backdrop").classList.add("open");
      };
      const editActivity = (activityId) => {
        const activity = state.activities.find((item) => item.id === activityId);
        const customer = activity && customerById(activity.customerId);
        if (!activity || !customer) {
          showToast("This activity is no longer available.");
          return;
        }
        const purchase = activity.type === "purchase" ? purchaseForActivity(activity) : null;
        if (activity.type === "purchase" && !purchase) {
          showToast("This purchase is not linked to a credit account and cannot be edited.");
          return;
        }
        const isPayment = activity.type === "payment";
        const isPurchase = activity.type === "purchase";
        const isOrder = activity.type === "order";
        const linkedOrderPurchase = isOrder ? purchaseForActivity(activity) : null;
        const linkedPurchase = isPayment && activity.purchaseId ? purchaseForActivity(activity) : null;
        const linkedPayment = isPurchase
          ? state.activities.find((item) => item.type === "payment" && item.purchaseId === purchase.id)
          : null;
        const hasItemDetails = isPurchase && Array.isArray(purchase.itemDetails) && purchase.itemDetails.length > 0;
        const initialPurchaseItems = isPurchase
          ? hasItemDetails
            ? purchase.itemDetails
            : purchase.items.map((name, index) => ({ name, price: index === 0 ? Number(purchase.amount) : 0 }))
          : [];
        const linkedOrderItems = linkedOrderPurchase && Array.isArray(linkedOrderPurchase.itemDetails) && linkedOrderPurchase.itemDetails.length
          ? linkedOrderPurchase.itemDetails
          : [{ name: activity.note || "Order item", price: hasOrderPrice(activity) ? orderPriceForActivity(activity) : "" }];
        const typeLabel = isPayment ? "Payment received" : isPurchase ? "Credit purchase" : isOrder ? "Order" : activity.type === "reminder" ? "Payment reminder" : "Customer note";
        const fields = `
          <div class="form-field full"><label for="edit-activity-customer">Customer</label><input class="form-control" id="edit-activity-customer" value="${escapeHTML(customer.name)}" readonly></div>
          <div class="form-field"><label for="edit-activity-type">Activity type</label><input class="form-control" id="edit-activity-type" value="${typeLabel}" readonly></div>
          <div class="form-field"><label for="edit-activity-date">Date *</label><input class="form-control" id="edit-activity-date" name="date" type="date" value="${escapeHTML(activity.date)}" required></div>
          ${isPayment || isPurchase ? `<div class="form-field full"><label for="edit-activity-amount">${isPayment ? "Payment amount" : "Purchase total"} (₦) *</label><input class="form-control" id="edit-activity-amount" name="amount" type="number" min="${isPurchase ? "0" : "0.01"}" step="0.01" value="${Number(activity.amount)}" ${isPurchase ? "readonly" : ""} required></div>` : ""}
          ${isOrder ? `<div class="form-field full"><label>Order items * (prices optional until completion)</label><div class="purchase-item-list" id="edit-order-item-list"></div><button class="purchase-item-add" id="edit-add-order-item" type="button">Add item</button><span class="form-hint">Leave all prices blank to save the order for later. Enter a price for every item before marking it completed.</span></div>
            <div class="form-field"><label for="edit-order-price">Order total (₦)</label><input class="form-control" id="edit-order-price" name="orderPrice" type="number" step="0.01" value="${hasOrderPrice(activity) ? orderPriceForActivity(activity) : ""}" readonly></div>
            <div class="form-field"><label for="edit-order-paid">Amount paid (₦) *</label><input class="form-control" id="edit-order-paid" name="amount" type="number" min="0" step="0.01" value="${orderPaid(activity)}" ${linkedOrderPurchase ? "readonly" : ""} required></div>
            <div class="form-field full"><label><input type="checkbox" name="delivered" ${orderIsComplete(activity) ? "checked" : ""} ${hasOrderPrice(activity) ? "" : 'disabled title="Add prices to every item before completing this order"'}> Delivered</label></div>` : ""}
          ${isPurchase ? `<div class="form-field full"><label for="edit-final-payment-date">Expected final payment date</label><input class="form-control" id="edit-final-payment-date" name="dueDate" type="date" value="${escapeHTML(purchase.dueDate || "")}"></div>
            <div class="form-field full"><label>Items and prices *</label><div class="purchase-item-list" id="edit-purchase-item-list"></div><button class="purchase-item-add" id="edit-add-purchase-item" type="button">Add item</button><span class="form-hint">${!hasItemDetails && purchase.items.length > 1 ? "This older purchase has no saved per-item prices. Review the prices before saving." : "Purchase total updates automatically from item prices."}</span></div>
            <div class="form-field full"><label for="edit-payment-received">Payment received with this purchase (₦)</label><input class="form-control" id="edit-payment-received" name="paymentReceived" type="number" min="0" step="0.01" value="${Number(linkedPayment?.amount || 0)}"></div>` : ""}
          ${!isOrder ? `<div class="form-field full"><label for="edit-activity-note">${isPurchase ? "Purchase note" : "Note"}${isPurchase ? "" : " *"}</label><textarea class="form-control" id="edit-activity-note" name="note" maxlength="240" ${isPurchase ? "" : "required"}>${escapeHTML(isPurchase ? purchase.note || "" : activity.note || "")}</textarea></div>` : ""}`;
        openModal("Edit customer activity", "Update the date and recorded details. Customer and activity type stay linked to the credit account.", fields, "Save changes", (data) => {
          const date = String(data.get("date"));
          const note = String(data.get("note") || "").trim();
          const previousState = structuredClone(state);
          if (isPayment) {
            const amount = Number(data.get("amount"));
            const availableBalance = Math.min(
              linkedPurchase ? Number(linkedPurchase.amount) : Number.POSITIVE_INFINITY,
              customer.balance + Number(activity.amount || 0)
            );
            if (!Number.isFinite(amount) || amount <= 0 || amount > availableBalance) {
              $("#form-error").textContent = `Enter a payment greater than zero and no more than ${formatMoney(availableBalance)}.`;
              $("#form-error").classList.add("visible");
              return false;
            }
            activity.amount = amount;
            activity.note = note || "Payment recorded";
            activity.date = date;
            syncCustomerAccount(customer.id);
          } else if (isPurchase) {
            const enteredItems = purchaseItemsEditor.getItems();
            const itemDetails = enteredItems.map((item) => ({ name: item.name.trim(), price: Number(item.price) }));
            const items = itemDetails.map((item) => item.name);
            const amount = itemDetails.reduce((sum, item) => sum + Math.round(item.price * 100), 0) / 100;
            const paymentReceived = Number(data.get("paymentReceived"));
            if (!enteredItems.length || enteredItems.length > 30 || enteredItems.some((item, index) =>
              !item.name.trim() || !item.price.trim() || !Number.isFinite(itemDetails[index].price) || itemDetails[index].price < 0
            )) {
              $("#form-error").textContent = "Enter a name and a valid price for each item (up to 30 items).";
              $("#form-error").classList.add("visible");
              return false;
            }
            const currentLinkedPayment = Number(linkedPayment?.amount || 0);
            if (!Number.isFinite(amount) || amount <= 0) {
              $("#form-error").textContent = "Enter a purchase total greater than zero.";
              $("#form-error").classList.add("visible");
              return false;
            }
            if (!Number.isFinite(paymentReceived) || paymentReceived < 0 || paymentReceived > amount) {
              $("#form-error").textContent = "Payment received must be zero or more and no greater than the purchase total.";
              $("#form-error").classList.add("visible");
              return false;
            }
            const maximumPaymentReceived = Math.min(
              amount,
              Math.max(0, customer.balance + currentLinkedPayment + amount - Number(purchase.amount || 0))
            );
            if (paymentReceived > maximumPaymentReceived) {
              $("#form-error").textContent = `Payment received must be between zero and ${formatMoney(maximumPaymentReceived)}.`;
              $("#form-error").classList.add("visible");
              return false;
            }
            purchase.amount = amount;
            purchase.items = items;
            purchase.itemDetails = itemDetails;
            purchase.date = date;
            purchase.dueDate = String(data.get("dueDate") || "");
            purchase.note = note;
            activity.amount = amount;
            activity.note = `Purchased: ${items.join(", ")}${note ? ` · ${note}` : ""}`;
            activity.date = date;
            if (paymentReceived > 0) {
              if (linkedPayment) {
                linkedPayment.amount = paymentReceived;
                linkedPayment.date = date;
                linkedPayment.note = "Payment received with purchase";
              } else {
                state.activities.unshift({
                  id: `a-${crypto.randomUUID()}`, customerId: customer.id,
                  purchaseId: purchase.id, type: "payment", amount: paymentReceived,
                  note: "Payment received with purchase", date
                });
              }
            } else if (linkedPayment) {
              state.activities = state.activities.filter((item) => item.id !== linkedPayment.id);
            }
            syncCustomerAccount(customer.id);
          } else if (isOrder) {
            const enteredOrderItems = orderItemsEditor.getItems();
            const orderItemDetails = enteredOrderItems.map((item) => ({ name: item.name.trim(), price: Number(item.price) }));
            const orderItems = orderItemDetails.map((item) => item.name);
            const pricing = calculateOrderPrice(enteredOrderItems);
            const orderPrice = pricing.total;
            const amountPaid = Number(data.get("amount"));
            if (!enteredOrderItems.length || enteredOrderItems.length > 30 || enteredOrderItems.some((item, index) =>
              !item.name.trim() || (item.price.trim() && (!Number.isFinite(orderItemDetails[index].price) || orderItemDetails[index].price < 0))
            ) || !pricing.valid ||
              !Number.isFinite(amountPaid) || amountPaid < 0 || (orderPrice === null ? amountPaid > 0 || Boolean(linkedOrderPurchase) : amountPaid > orderPrice)) {
              $("#form-error").textContent = linkedOrderPurchase
                ? "Keep a price on this existing priced order. Enter valid prices for every item and an amount paid no greater than the total."
                : "Enter a name for each item and either leave all prices blank or enter a valid price for every item.";
              $("#form-error").classList.add("visible");
              return false;
            }
            const previousOwing = linkedOrderPurchase ? orderOwing(activity) || 0 : 0;
            activity.note = orderItems.join(", ");
            activity.price = orderPrice;
            activity.delivered = orderPrice !== null && data.get("delivered") === "on";
            activity.date = date;
            activity.amount = amountPaid;
            if (linkedOrderPurchase) {
              linkedOrderPurchase.amount = orderPrice;
              linkedOrderPurchase.items = orderItems;
              linkedOrderPurchase.itemDetails = orderItemDetails;
              linkedOrderPurchase.amountPaid = amountPaid;
              linkedOrderPurchase.date = date;
              const initialPayment = state.activities.find((item) =>
                item.type === "payment" && item.purchaseId === linkedOrderPurchase.id && item.note === "Payment received with order"
              );
              if (initialPayment) initialPayment.date = date;
              customer.balance = Math.max(0, Number(customer.balance || 0) + orderPrice - amountPaid - previousOwing);
            } else if (orderPrice !== null) {
              const purchaseId = `p-${crypto.randomUUID()}`;
              state.purchases.unshift({
                id: purchaseId,
                customerId: customer.id,
                items: orderItems,
                itemDetails: orderItemDetails,
                amount: orderPrice,
                amountPaid,
                date,
                dueDate: "",
                note: "Customer order",
                source: "order"
              });
              activity.purchaseId = purchaseId;
              customer.balance = Math.max(0, Number(customer.balance || 0) + orderPrice - amountPaid);
              if (amountPaid > 0) {
                state.activities.unshift({
                  id: `a-${crypto.randomUUID()}`,
                  customerId: customer.id,
                  purchaseId,
                  type: "payment",
                  amount: amountPaid,
                  note: "Payment received with order",
                  date
                });
              }
            }
          } else {
            activity.note = note;
            activity.date = date;
          }
          if (!saveState()) {
            state = previousState;
            render();
            return false;
          }
          render();
          if (!isOrder) showToast("Activity updated and customer account refreshed.");
        });
        const purchaseItemsEditor = isPurchase
          ? createPurchaseItemsEditor($("#edit-purchase-item-list"), $("#edit-add-purchase-item"), initialPurchaseItems, $("#edit-activity-amount"))
          : null;
        if (purchaseItemsEditor) purchaseItemsEditor.setRequired(true);
        const orderItemsEditor = isOrder
          ? createPurchaseItemsEditor($("#edit-order-item-list"), $("#edit-add-order-item"), linkedOrderItems, $("#edit-order-price"))
          : null;
        if (orderItemsEditor) orderItemsEditor.setRequired(true, false);
      };
      const toggleOrderDelivered = (activityId, delivered) => {
        const activity = state.activities.find((item) => item.id === activityId && item.type === "order");
        if (!activity) {
          showToast("This order is no longer available.");
          renderActivities();
          renderOrders();
          return;
        }
        if (delivered && !hasOrderPrice(activity)) {
          showToast("Add a price to every order item before marking it completed.");
          renderActivities();
          renderOrders();
          return;
        }
        const previousDelivered = activity.delivered === true;
        activity.delivered = delivered;
        if (!saveState()) {
          activity.delivered = previousDelivered;
          renderActivities();
          renderOrders();
          return;
        }
        renderActivities();
        renderOrders();
      };
      const customerStatement = (customer, selection = {}) => {
        const rangeStart = selection.rangeStart || "";
        const rangeEnd = selection.rangeEnd || "";
        const inSelectedPeriod = (date) => {
          const recordDate = String(date || "").slice(0, 10);
          return (!rangeStart || recordDate >= rangeStart) &&
            (!rangeEnd || recordDate <= rangeEnd);
        };
        const purchases = state.purchases
          .filter((purchase) => purchase.customerId === customer.id && inSelectedPeriod(purchase.date))
          .map((purchase) => {
            const linkedActivity = state.activities.find((activity) =>
              activity.customerId === customer.id &&
              activity.purchaseId === purchase.id &&
              (activity.type === "purchase" || activity.type === "order")
            );
            const itemDetails = Array.isArray(purchase.itemDetails) && purchase.itemDetails.length
              ? purchase.itemDetails
              : (purchase.items || []).map((name, index) => ({
                  name,
                  price: index === 0 ? Number(purchase.amount || 0) : 0
                }));
            const amount = Number(purchase.amount || 0);
            const amountPaid = Number(purchase.amountPaid || 0);
            return {
              type: purchase.source === "order" || linkedActivity?.type === "order" ? "order" : "purchase",
              date: purchase.date,
              items: itemDetails,
              amount,
              paid: amountPaid,
              owing: Math.max(0, amount - amountPaid),
              note: purchase.note,
              delivered: linkedActivity?.delivered
            };
          });
        const orders = state.activities
          .filter((activity) =>
            activity.customerId === customer.id &&
            activity.type === "order" &&
            inSelectedPeriod(activity.date) &&
            !purchaseForActivity(activity)
          )
          .map((activity) => ({
            type: "order",
            date: activity.date,
            items: [{ name: activity.note || "Order item", price: hasOrderPrice(activity) ? orderPriceForActivity(activity) : null }],
            amount: hasOrderPrice(activity) ? orderPriceForActivity(activity) : null,
            paid: orderPaid(activity),
            owing: orderOwing(activity),
            delivered: activity.delivered === true
          }));
        const purchaseRecords = purchases.filter((purchase) => purchase.type === "purchase");
        const orderedRecords = [...purchases.filter((purchase) => purchase.type === "order"), ...orders]
          .sort((first, second) => String(first.date || "").localeCompare(String(second.date || "")));
        const payments = state.activities
          .filter((activity) =>
            activity.customerId === customer.id &&
            activity.type === "payment" &&
            inSelectedPeriod(activity.date)
          )
          .slice()
          .sort((first, second) => String(first.date || "").localeCompare(String(second.date || "")));
        const totalPurchased = purchaseRecords.reduce((total, purchase) => total + purchase.amount, 0);
        const totalOrdered = orderedRecords.reduce((total, order) => total + (order.amount || 0), 0);
        const totalPayments = payments.reduce((total, payment) => total + (Number(payment.amount) || 0), 0);
        const balance = Number(customer.balance || 0);
        const accountOwing = Number.isFinite(balance) ? Math.max(0, balance) : 0;
        const rangeLabel = rangeStart && rangeEnd
          ? `${shortDate(rangeStart)} to ${shortDate(rangeEnd)}`
          : rangeStart
            ? `From ${shortDate(rangeStart)}`
            : rangeEnd
              ? `Through ${shortDate(rangeEnd)}`
              : "All dates";
        return {
          customer,
          rangeLabel,
          purchases: purchaseRecords,
          orders: orderedRecords,
          payments,
          totalPurchased,
          totalOrdered,
          totalPayments,
          accountOwing,
          unpricedOrderCount: orderedRecords.filter((order) => order.owing === null).length,
          date: new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
        };
      };
      const createStatementCanvas = (statement) => {
        const width = 1200;
        const padding = 72;
        const blocks = [
          { text: "ETHEREAL COLLECTIONS", size: 24, bold: true, color: "#2e6d53", gap: 30 },
          { text: "Customer transaction statement", size: 42, bold: true, color: "#202b27", gap: 22 },
          { text: statement.customer.name, size: 30, bold: true, color: "#202b27", gap: 8 },
          { text: `Statement period: ${statement.rangeLabel}`, size: 18, bold: false, color: "#78827d", gap: 5 },
          { text: `Statement date: ${statement.date}`, size: 18, bold: false, color: "#78827d", gap: 28 },
          { text: "ACCOUNT SUMMARY", size: 21, bold: true, color: "#2e6d53", gap: 10 },
          { text: `Purchased items total: ${formatMoney(statement.totalPurchased)}`, size: 19, bold: false, color: "#445148", gap: 5 },
          { text: `Orders total: ${formatMoney(statement.totalOrdered)}`, size: 19, bold: false, color: "#445148", gap: 5 },
          { text: `Payments received: ${formatMoney(statement.totalPayments)}`, size: 19, bold: false, color: "#445148", gap: 5 },
          { text: `Current balance owing: ${formatMoney(statement.accountOwing)}`, size: 24, bold: true, color: "#b94c46", gap: 26 },
          { text: "PURCHASED ITEMS", size: 24, bold: true, color: "#202b27", gap: 10 }
        ];
        const addTransactionRecords = (records, label) => {
          if (!records.length) {
            blocks.push({ text: `No ${label.toLowerCase()} recorded.`, size: 18, bold: false, color: "#78827d", gap: 12 });
            return;
          }
          records.forEach((record) => {
            const total = record.amount === null ? "not recorded" : formatMoney(record.amount);
            blocks.push({
              text: `${shortDate(record.date)} · ${label} · Total: ${total}`,
              size: 18, bold: true, color: label === "Order" ? "#a96828" : "#445148", gap: 4
            });
            record.items.forEach((item) => {
              const itemPrice = item.price === null ? "not recorded" : formatMoney(item.price);
              blocks.push({ text: `  ${item.name} · ${itemPrice}`, size: 17, bold: false, color: "#445148", gap: 3 });
            });
            blocks.push({
              text: `Paid: ${formatMoney(record.paid)} · Outstanding: ${record.owing === null ? "not recorded" : formatMoney(record.owing)}`,
              size: 15, bold: false, color: "#78827d", gap: record.note || record.delivered !== undefined ? 4 : 10
            });
            if (record.note) {
              blocks.push({
                text: record.note,
                size: 15,
                bold: false,
                color: "#78827d",
                gap: record.delivered !== undefined ? 4 : 10
              });
            }
            if (record.delivered !== undefined) {
              blocks.push({
                text: record.delivered ? "Status: Delivered" : "Status: Item on the way",
                size: 15, bold: false, color: record.delivered ? "#2e6d53" : "#a96828", gap: 10
              });
            }
          });
        };
        addTransactionRecords(statement.purchases, "Purchase");
        blocks.push({ text: "ORDERS", size: 24, bold: true, color: "#202b27", gap: 10 });
        addTransactionRecords(statement.orders, "Order");
        blocks.push({ text: "PAYMENTS RECEIVED", size: 24, bold: true, color: "#202b27", gap: 10 });
        if (statement.payments.length) {
          statement.payments.forEach((payment) => {
            blocks.push(
              { text: `${shortDate(payment.date)} · ${payment.note || "Payment received"}`, size: 18, bold: false, color: "#445148", gap: 3 },
              { text: formatMoney(payment.amount), size: 18, bold: true, color: "#2e6d53", gap: 10 }
            );
          });
        } else {
          blocks.push({ text: "No payments recorded.", size: 18, bold: false, color: "#78827d", gap: 10 });
        }
        blocks.push(
          { text: `Total payments received: ${formatMoney(statement.totalPayments)}`, size: 21, bold: true, color: "#2e6d53", gap: 8 },
          { text: `Current balance owing: ${formatMoney(statement.accountOwing)}`, size: 26, bold: true, color: "#b94c46", gap: 20 }
        );
        if (statement.unpricedOrderCount) {
          blocks.push({
            text: `${statement.unpricedOrderCount} older order(s) have no saved price and are excluded from the order total.`,
            size: 15, bold: false, color: "#78827d", gap: 0
          });
        }
        blocks.push(
          { text: "Ethereal Collections contact details", size: 20, bold: true, color: "#2e6d53", gap: 8 },
          { text: `WhatsApp: ${COMPANY_DETAILS.whatsapp}`, size: 18, bold: false, color: "#445148", gap: 4 },
          { text: `Email: ${COMPANY_DETAILS.email}`, size: 18, bold: false, color: "#445148", gap: 0 }
        );

        const measureCanvas = document.createElement("canvas");
        const measureContext = measureCanvas.getContext("2d");
        if (!measureContext) throw new Error("Canvas is unavailable.");
        const contentWidth = width - padding * 2;
        blocks.forEach((block) => {
          block.lines = [];
          measureContext.font = `${block.bold ? "700" : "400"} ${block.size}px Arial, sans-serif`;
          let line = "";
          String(block.text).split(/\s+/).forEach((word) => {
            const candidate = line ? `${line} ${word}` : word;
            if (line && measureContext.measureText(candidate).width > contentWidth) {
              block.lines.push(line);
              line = word;
            } else {
              line = candidate;
            }
          });
          if (line) block.lines.push(line);
          block.lineHeight = Math.ceil(block.size * 1.55);
        });
        const height = padding * 2 + blocks.reduce((total, block) =>
          total + block.lines.length * block.lineHeight + block.gap, 0);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        let y = padding;
        blocks.forEach((block) => {
          context.font = `${block.bold ? "700" : "400"} ${block.size}px Arial, sans-serif`;
          context.fillStyle = block.color;
          block.lines.forEach((line) => {
            context.fillText(line, padding, y);
            y += block.lineHeight;
          });
          y += block.gap;
        });
        return canvas;
      };
      const createActivityReportCanvas = (customer, selection) => {
        const width = 1100;
        const padding = 64;
        const activityTypeNames = {
          all: "All activities",
          order: "Orders",
          payment: "Payments",
          purchase: "Purchases",
          reminder: "Reminders",
          note: "Notes"
        };
        const rangeLabel = selection.rangeStart && selection.rangeEnd
          ? `${shortDate(selection.rangeStart)} to ${shortDate(selection.rangeEnd)}`
          : selection.rangeStart
            ? `From ${shortDate(selection.rangeStart)}`
            : selection.rangeEnd
              ? `Through ${shortDate(selection.rangeEnd)}`
              : "All dates";
        const blocks = [
          { text: "ETHEREAL COLLECTIONS", size: 22, bold: true, color: "#2e6d53", gap: 24 },
          { text: "Customer activity report", size: 38, bold: true, color: "#202b27", gap: 16 },
          { text: customer.name, size: 28, bold: true, color: "#202b27", gap: 10 },
          { text: `Filter: ${activityTypeNames[selection.activityType] || "All activities"} · ${rangeLabel}`, size: 17, bold: false, color: "#78827d", gap: 8 },
          { text: `${selection.activities.length} ${selection.activities.length === 1 ? "activity" : "activities"}`, size: 17, bold: true, color: "#445148", gap: 20 }
        ];
        selection.activities.forEach((activity) => {
          const typeName = activityTypeNames[activity.type] || "Activity";
          const details = activity.type === "order"
            ? `Price: ${hasOrderPrice(activity) ? formatMoney(orderPriceForActivity(activity)) : "not recorded"} · Paid: ${formatMoney(orderPaid(activity))} · Owing: ${orderOwing(activity) === null ? "not recorded" : formatMoney(orderOwing(activity))} · ${activity.delivered ? "Delivered" : "Item on the way"}`
            : activity.type === "payment" || activity.type === "purchase"
              ? `${activity.type === "payment" ? "Amount received" : "Purchase total"}: ${formatMoney(activity.amount)}`
              : "";
          blocks.push(
            { text: `${shortDate(activity.date)} · ${typeName}`, size: 18, bold: true, color: activity.type === "order" ? "#a96828" : "#2e6d53", gap: 3 },
            { text: activity.note || "Activity logged", size: 17, bold: false, color: "#445148", gap: details ? 3 : 12 }
          );
          if (details) blocks.push({ text: details, size: 15, bold: false, color: "#78827d", gap: 12 });
        });
        blocks.push(
          { text: "Ethereal Collections contact details", size: 20, bold: true, color: "#2e6d53", gap: 8 },
          { text: `WhatsApp: ${COMPANY_DETAILS.whatsapp}`, size: 18, bold: false, color: "#445148", gap: 4 },
          { text: `Email: ${COMPANY_DETAILS.email}`, size: 18, bold: false, color: "#445148", gap: 0 }
        );

        const measureCanvas = document.createElement("canvas");
        const measureContext = measureCanvas.getContext("2d");
        if (!measureContext) throw new Error("Canvas is unavailable.");
        const contentWidth = width - padding * 2;
        blocks.forEach((block) => {
          block.lines = [];
          measureContext.font = `${block.bold ? "700" : "400"} ${block.size}px Arial, sans-serif`;
          let line = "";
          String(block.text).split(/\s+/).forEach((word) => {
            const candidate = line ? `${line} ${word}` : word;
            if (line && measureContext.measureText(candidate).width > contentWidth) {
              block.lines.push(line);
              line = word;
            } else {
              line = candidate;
            }
          });
          if (line) block.lines.push(line);
          block.lineHeight = Math.ceil(block.size * 1.55);
        });
        const height = padding * 2 + blocks.reduce((total, block) =>
          total + block.lines.length * block.lineHeight + block.gap, 0);
        if (height > 20000) throw new Error("This report is too long for one image. Narrow the date range or activity type.");
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        let y = padding;
        blocks.forEach((block) => {
          context.font = `${block.bold ? "700" : "400"} ${block.size}px Arial, sans-serif`;
          context.fillStyle = block.color;
          block.lines.forEach((line) => {
            context.fillText(line, padding, y);
            y += block.lineHeight;
          });
          y += block.gap;
        });
        return canvas;
      };
      const paymentDateLabel = (payment) => {
        if (!payment?.date) return "Date not recorded";
        const date = new Date(`${payment.date}T12:00:00`);
        return Number.isNaN(date.getTime())
          ? String(payment.date)
          : date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
      };
      const createPaymentCompletedCanvas = (customer, lastPayment) => {
        const width = 1080;
        const height = 1350;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable.");

        const roundedRect = (x, y, rectWidth, rectHeight, radius, color) => {
          context.fillStyle = color;
          context.beginPath();
          context.moveTo(x + radius, y);
          context.arcTo(x + rectWidth, y, x + rectWidth, y + rectHeight, radius);
          context.arcTo(x + rectWidth, y + rectHeight, x, y + rectHeight, radius);
          context.arcTo(x, y + rectHeight, x, y, radius);
          context.arcTo(x, y, x + rectWidth, y, radius);
          context.closePath();
          context.fill();
        };
        const drawCenteredText = (text, y, maxWidth, size, color, bold = true) => {
          let fontSize = size;
          context.textAlign = "center";
          context.fillStyle = color;
          do {
            context.font = `${bold ? "700" : "400"} ${fontSize}px Arial, sans-serif`;
            if (context.measureText(text).width <= maxWidth || fontSize <= 20) break;
            fontSize -= 2;
          } while (fontSize > 20);
          context.fillText(text, width / 2, y);
        };

        const background = context.createLinearGradient(0, 0, width, height);
        background.addColorStop(0, "#f5f2e9");
        background.addColorStop(1, "#e5eddf");
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
        context.shadowColor = "rgba(13, 45, 36, .18)";
        context.shadowBlur = 32;
        context.shadowOffsetY = 12;
        roundedRect(48, 48, 984, 1254, 34, "#ffffff");
        context.shadowColor = "transparent";
        context.shadowBlur = 0;
        context.shadowOffsetY = 0;

        const header = context.createLinearGradient(48, 48, 1032, 430);
        header.addColorStop(0, "#0d2d24");
        header.addColorStop(1, "#236047");
        roundedRect(48, 48, 984, 382, 34, header);
        context.fillStyle = header;
        context.fillRect(48, 350, 984, 80);

        drawCenteredText(COMPANY_DETAILS.name, 130, 880, 27, "#dcebb3");
        roundedRect(360, 178, 360, 48, 24, "rgba(255,255,255,.13)");
        drawCenteredText("A MOMENT WORTH CELEBRATING", 210, 330, 14, "#ffffff");
        drawCenteredText("Payment completed", 305, 900, 58, "#ffffff");
        drawCenteredText("Your account is now paid in full", 356, 880, 22, "#e5eddf", false);

        context.beginPath();
        context.arc(width / 2, 445, 58, 0, Math.PI * 2);
        context.fillStyle = "#c8e86b";
        context.fill();
        context.beginPath();
        context.moveTo(1054 / 2, 445);
        context.lineTo(1070 / 2, 461);
        context.lineTo(1104 / 2, 425);
        context.strokeStyle = "#174936";
        context.lineWidth = 9;
        context.lineCap = "round";
        context.lineJoin = "round";
        context.stroke();

        drawCenteredText(customer.name, 570, 860, 42, "#17201b");
        drawCenteredText("Thank you for choosing Ethereal Collections.", 620, 880, 22, "#657069", false);
        roundedRect(112, 686, 856, 268, 22, "#f5f8ef");
        drawCenteredText("YOUR LAST PAYMENT", 748, 760, 17, "#657069");
        drawCenteredText(
          lastPayment ? formatMoney(lastPayment.amount) : "Payment details not recorded",
          824,
          780,
          48,
          "#174936"
        );
        drawCenteredText(paymentDateLabel(lastPayment), 882, 780, 20, "#657069", false);

        roundedRect(272, 1010, 536, 64, 32, "#edf2e2");
        drawCenteredText("BALANCE OWING  ·  ₦0", 1052, 490, 19, "#174936");
        drawCenteredText("We appreciate your trust and support.", 1150, 870, 25, "#17201b");
        drawCenteredText(`${COMPANY_DETAILS.whatsapp}  ·  ${COMPANY_DETAILS.email}`, 1204, 880, 17, "#657069", false);
        drawCenteredText("With gratitude, Ethereal Collections", 1250, 880, 18, "#174936");
        return canvas;
      };
      const canvasJpeg = (canvas) => new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Could not encode the statement image."));
        }, "image/jpeg", 0.94);
      });
      const pdfFromJpeg = (jpegBytes, imageWidth, imageHeight) => {
        const encoder = new TextEncoder();
        const parts = [];
        const offsets = [0];
        let length = 0;
        const append = (bytes) => {
          parts.push(bytes);
          length += bytes.length;
        };
        const appendText = (text) => append(encoder.encode(text));
        const addObject = (number, contentParts) => {
          offsets[number] = length;
          appendText(`${number} 0 obj\n`);
          contentParts.forEach((part) => typeof part === "string" ? appendText(part) : append(part));
          appendText("\nendobj\n");
        };
        appendText("%PDF-1.4\n");
        addObject(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
        addObject(2, ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"]);
        const pageWidth = 612;
        const pageHeight = (pageWidth * imageHeight / imageWidth).toFixed(2);
        addObject(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`]);
        addObject(4, [
          `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
          jpegBytes,
          "\nendstream"
        ]);
        const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`;
        addObject(5, [`<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream`]);
        const xrefOffset = length;
        appendText(`xref\n0 6\n0000000000 65535 f \n`);
        for (let number = 1; number <= 5; number += 1) {
          appendText(`${String(offsets[number]).padStart(10, "0")} 00000 n \n`);
        }
        appendText(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
        return new Blob(parts, { type: "application/pdf" });
      };
      const downloadStatement = (blob, filename) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      };
      const shareCustomerStatement = async (customerId, format) => {
        const customer = customerById(customerId);
        if (!customer) {
          showToast("Customer statement is unavailable.");
          return;
        }
        try {
          const selection = filterActivities(state.activities.filter((activity) => activity.customerId === customerId));
          if (selection.invalidDateRange) {
            showToast("The start date must be on or before the end date.");
            return;
          }
          const statement = customerStatement(customer, selection);
          const canvas = createStatementCanvas(statement);
          const jpeg = await canvasJpeg(canvas);
          const isPdf = format === "pdf";
          const blob = isPdf
            ? pdfFromJpeg(new Uint8Array(await jpeg.arrayBuffer()), canvas.width, canvas.height)
            : jpeg;
          const extension = isPdf ? "pdf" : "jpg";
          const safeName = customer.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "customer";
          const rangeSuffix = [selection.rangeStart, selection.rangeEnd].filter(Boolean).join("-to-") || "all-dates";
          const filename = `statement-${safeName}-${rangeSuffix}.${extension}`;
          if (typeof File !== "undefined" && navigator.share && navigator.canShare) {
            const file = new File([blob], filename, { type: blob.type });
            try {
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({
                  files: [file],
                  title: "Customer transaction statement",
                  text: `Customer transaction statement for ${customer.name}\n\n${companyContactText()}`
                });
                showToast("Statement shared.");
                return;
              }
            } catch (error) {
              if (error.name === "AbortError") return;
              console.error("Could not share customer statement:", error);
              downloadStatement(blob, filename);
              showToast("Sharing is unavailable. The statement was downloaded instead.");
              return;
            }
          }
          downloadStatement(blob, filename);
          showToast("Statement downloaded. You can share it with the customer from your device.");
        } catch (error) {
          console.error("Could not create customer statement:", error);
          showToast("Could not create the statement. Please try again.");
        }
      };
      const sharePaymentAppreciation = async (customerId) => {
        const customer = customerById(customerId);
        const purchases = state.purchases.filter((purchase) => purchase.customerId === customerId);
        const purchaseTotal = purchases.reduce((sum, purchase) => sum + Number(purchase.amount || 0), 0);
        if (!customer || !isFullyRepaid(customer, purchaseTotal)) {
          showToast("A payment-completed card is unavailable for this customer.");
          return;
        }
        const lastPayment = state.activities
          .filter((activity) => activity.customerId === customerId && activity.type === "payment")
          .slice()
          .sort((first, second) => String(second.date || "").localeCompare(String(first.date || "")))[0] || null;
        try {
          const blob = await canvasJpeg(createPaymentCompletedCanvas(customer, lastPayment));
          const safeName = customer.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "customer";
          const filename = `payment-completed-${safeName}.jpg`;
          const message = lastPayment
            ? `Payment completed for ${customer.name}. Last payment: ${formatMoney(lastPayment.amount)} on ${paymentDateLabel(lastPayment)}. Thank you for choosing Ethereal Collections. 🙏`
            : `Payment completed for ${customer.name}. Thank you for choosing Ethereal Collections. 🙏`;
          if (typeof File !== "undefined" && navigator.share && navigator.canShare) {
            const file = new File([blob], filename, { type: blob.type });
            try {
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: "Payment completed", text: message });
                showToast("Thank-you card shared.");
                return;
              }
            } catch (error) {
              if (error.name === "AbortError") return;
              console.error("Could not share payment-completed card:", error);
              downloadStatement(blob, filename);
              showToast("Sharing is unavailable. The thank-you card was downloaded instead.");
              return;
            }
          }
          downloadStatement(blob, filename);
          showToast("Thank-you card downloaded. You can share it with the customer from your device.");
        } catch (error) {
          console.error("Could not create payment-completed card:", error);
          showToast(error instanceof Error ? error.message : "Could not create the thank-you card. Please try again.");
        }
      };
      const shareLoggedActivity = async (activityId) => {
        const activity = state.activities.find((item) => item.id === activityId);
        if (!activity) {
          showToast("This activity is no longer available.");
          return;
        }
        const customer = customerById(activity.customerId) ||
          recycleBinEntryByCustomerId(activity.customerId)?.customer;
        const customerName = customer?.name || "Removed customer";
        const typeLabels = {
          order: "Customer order",
          payment: "Payment received",
          purchase: "Credit purchase",
          reminder: "Payment reminder",
          note: "Customer note"
        };
        const details = [`Details: ${activity.note || "Activity logged"}`];
        if (activity.type === "payment") {
          details.push(`Amount received: ${formatMoney(activity.amount)}`);
        } else if (activity.type === "purchase") {
          details.push(`Purchase total: ${formatMoney(purchaseForActivity(activity)?.amount ?? activity.amount)}`);
        } else if (activity.type === "order") {
          details.push(`Order total: ${hasOrderPrice(activity) ? formatMoney(orderPriceForActivity(activity)) : "Price not recorded"}`);
          details.push(`Amount paid: ${formatMoney(orderPaid(activity))}`);
          const owing = orderOwing(activity);
          details.push(`Outstanding: ${owing === null ? "Not recorded" : formatMoney(owing)}`);
          details.push(`Status: ${!hasOrderPrice(activity) ? "Price needed" : activity.delivered ? "Delivered" : "Item on the way"}`);
        }
        const text = [
          COMPANY_DETAILS.name,
          typeLabels[activity.type] || "Customer activity",
          `Customer: ${customerName}`,
          `Date: ${shortDate(activity.date)}`,
          ...details
        ].join("\n");
        if (typeof navigator.share === "function") {
          try {
            await navigator.share({ title: typeLabels[activity.type] || "Customer activity", text });
            showToast("Activity shared.");
          } catch (error) {
            if (error.name === "AbortError") return;
            console.error("Could not share activity:", error);
            showToast("Could not open the share interface. Please try again.");
          }
          return;
        }
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(text);
            showToast("Activity copied. You can paste it into a message.");
          } catch (error) {
            console.error("Could not copy activity for sharing:", error);
            showToast("Could not share this activity in your browser.");
          }
          return;
        }
        showToast("Activity sharing is not supported in this browser.");
      };
      const shareCustomerActivities = async (customerId, timeframeDays) => {
        const customer = customerById(customerId);
        if (!customer) {
          showToast("Customer activities are unavailable.");
          return;
        }
        if (timeframeDays !== 7 && timeframeDays !== 30) {
          showToast("Choose a valid activity timeframe.");
          return;
        }
        const rangeEnd = dateOffset(0);
        const rangeStart = dateOffset(1 - timeframeDays);
        const selection = filterActivities(
          state.activities.filter((activity) => activity.customerId === customerId),
          { rangeStart, rangeEnd }
        );
        if (selection.invalidDateRange) {
          showToast("The start date must be on or before the end date.");
          return;
        }
        if (!selection.activities.length) {
          showToast("There are no activities matching the selected filters to share.");
          return;
        }
        try {
          const canvas = createActivityReportCanvas(customer, selection);
          const blob = await canvasJpeg(canvas);
          const safeName = customer.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "customer";
          const rangeSuffix = [selection.rangeStart, selection.rangeEnd].filter(Boolean).join("-to-") || "all-dates";
          const filename = `activities-${safeName}-${rangeSuffix}.jpg`;
          if (typeof File !== "undefined" && navigator.share && navigator.canShare) {
            const file = new File([blob], filename, { type: blob.type });
            try {
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({
                  files: [file],
                  title: "Customer activity report",
                  text: `Selected activities for ${customer.name}\n\n${companyContactText()}`
                });
                showToast("Activities shared.");
                return;
              }
            } catch (error) {
              if (error.name === "AbortError") return;
              console.error("Could not share customer activities:", error);
              downloadStatement(blob, filename);
              showToast("Sharing is unavailable. The activity report was downloaded instead.");
              return;
            }
          }
          downloadStatement(blob, filename);
          showToast("Activity report downloaded. You can share it with the customer from your device.");
        } catch (error) {
          console.error("Could not create customer activity report:", error);
          showToast(error instanceof Error ? error.message : "Could not create the activity report. Please try again.");
        }
      };
      const chooseCustomerShareOptions = (customerId) => {
        const customer = customerById(customerId);
        if (!customer) {
          showToast("Customer reports are unavailable.");
          return;
        }
        openModal("Share customer records", `Choose a statement or activity report for ${customer.name}.`, `
          <div class="form-field full">
            <label for="customer-share-type">What would you like to share?</label>
            <select class="form-control" id="customer-share-type" name="shareType">
              <option value="statement">Transaction statement</option>
              <option value="activities">Activity report</option>
            </select>
          </div>
          <div class="form-field full" id="statement-format-field">
            <label for="statement-format">Statement file format</label>
            <select class="form-control" id="statement-format" name="format">
              <option value="jpeg">JPEG image</option>
              <option value="pdf">PDF document</option>
            </select>
          </div>
          <div class="form-field full" id="activity-timeframe-field">
            <label for="activity-report-timeframe">Activity report timeframe</label>
            <select class="form-control" id="activity-report-timeframe" name="timeframe">
              <option value="30" selected>Last 30 days</option>
              <option value="7">Last 7 days</option>
            </select>
          </div>
          <p class="form-hint">The timeframe applies to activity reports. Statements continue to use the activity filters currently selected on the page.</p>`, "Share", (data) => {
          const shareType = String(data.get("shareType"));
          if (shareType === "activities") {
            const timeframeDays = Number(data.get("timeframe"));
            if (timeframeDays !== 7 && timeframeDays !== 30) {
              $("#form-error").textContent = "Choose a valid activity timeframe.";
              $("#form-error").classList.add("visible");
              return false;
            }
            shareCustomerActivities(customerId, timeframeDays);
            return;
          }
          if (shareType !== "statement") {
            $("#form-error").textContent = "Choose a statement or activity report.";
            $("#form-error").classList.add("visible");
            return false;
          }
          const format = String(data.get("format"));
          if (format !== "jpeg" && format !== "pdf") {
            $("#form-error").textContent = "Choose JPEG or PDF.";
            $("#form-error").classList.add("visible");
            return false;
          }
          shareCustomerStatement(customerId, format);
        });
        const shareTypeSelect = $("#customer-share-type");
        const updateShareFields = () => {
          const sharingActivities = shareTypeSelect.value === "activities";
          $("#statement-format-field").style.display = sharingActivities ? "none" : "";
          $("#activity-timeframe-field").style.display = sharingActivities ? "" : "none";
        };
        shareTypeSelect.addEventListener("change", updateShareFields);
        updateShareFields();
      };
      const logActivity = (preselectedId, preselectedType) => {
        if (!state.customers.length) {
          showToast("Add a customer before logging activity.");
          return;
        }
        const preselectedCustomer = customerById(preselectedId);
        openModal("Log customer activity", "Record a customer note, payment, credit purchase, or order.", `
          <div class="form-field full">
            <label for="activity-customer-search">Customer *</label>
            <input class="form-control" id="activity-customer-search" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="activity-customer-options" placeholder="Type a customer name" value="${escapeHTML(preselectedCustomer?.name || "")}">
            <input id="activity-customer-id" name="customerId" type="hidden" value="${escapeHTML(preselectedCustomer?.id || "")}">
            <div class="customer-suggestions" id="activity-customer-options" role="listbox" hidden></div>
            <span class="form-hint" id="activity-customer-hint">${preselectedCustomer ? `${escapeHTML(preselectedCustomer.name)} selected. Type to change.` : "Type a name and choose a matching customer."}</span>
          </div>
          <div class="form-field"><label for="activity-type">Activity type</label><select class="form-control" id="activity-type" name="type"><option value="payment">Payment received</option><option value="purchase">Credit purchase</option><option value="credit">Credit (no purchase)</option><option value="order" ${preselectedType === "order" ? "selected" : ""}>Order</option><option value="note">Customer note</option><option value="reminder">Payment reminder</option></select></div>
          <div class="form-field"><label for="activity-date">Date</label><input class="form-control" id="activity-date" name="date" type="date" value="${dateOffset(0)}" required></div>
          <div class="form-field full" id="payment-amount-field" style="display:none"><label for="activity-amount">Payment amount *</label><input class="form-control" id="activity-amount" name="amount" type="number" min="0.01" step="0.01" placeholder="0.00"></div>
          <div class="form-field full" id="credit-amount-field" style="display:none"><label for="activity-credit-amount">Credit amount *</label><input class="form-control" id="activity-credit-amount" name="creditAmount" type="number" min="0.01" step="0.01" placeholder="0.00"></div>
          <div class="form-field full" id="credit-deposit-field" style="display:none"><label for="activity-credit-deposit">Initial deposit (₦) (optional)</label><input class="form-control" id="activity-credit-deposit" name="creditDeposit" type="number" min="0" step="0.01" value="0" placeholder="0.00"></div>
          <div class="form-field full" id="credit-due-date-field" style="display:none"><label for="activity-credit-due-date">Expected final payment date</label><input class="form-control" id="activity-credit-due-date" name="creditDueDate" type="date" value="${nextMonthlyDueDate()}"></div>
          <div class="form-field full" id="purchase-final-date-field" style="display:none"><label for="activity-final-payment-date">Expected final payment date</label><input class="form-control" id="activity-final-payment-date" name="dueDate" type="date" value="${nextMonthlyDueDate()}"></div>
          <div class="form-field full" id="purchase-items-field" style="display:none">
            <label>Items and prices *</label>
            <div class="purchase-item-list" id="purchase-item-list"></div>
            <button class="purchase-item-add" id="add-purchase-item" type="button">Add item</button>
            <span class="form-hint">Purchase total updates automatically from item prices.</span>
          </div>
          <div class="form-field full" id="purchase-payment-field" style="display:none"><label for="activity-payment-received">Payment received with purchase (₦)</label><input class="form-control" id="activity-payment-received" name="paymentReceived" type="number" min="0" step="0.01" value="0" placeholder="0.00"></div>
          <div class="form-field full" id="order-item-field" style="display:none">
            <label>Order items * (prices optional until completion)</label>
            <div class="purchase-item-list" id="order-item-list"></div>
            <button class="purchase-item-add" id="add-order-item" type="button">Add item</button>
            <span class="form-hint">Leave all prices blank to save the order for later. Enter a price for every item before marking it completed.</span>
          </div>
          <div class="form-field full" id="order-price-field" style="display:none"><label for="activity-order-price">Order total (₦)</label><input class="form-control" id="activity-order-price" name="orderPrice" type="number" step="0.01" placeholder="0.00" readonly></div>
          <div class="form-field full" id="order-payment-field" style="display:none"><label for="activity-order-paid">Amount paid to order (₦) *</label><input class="form-control" id="activity-order-paid" name="orderPaid" type="number" min="0" step="0.01" value="0" placeholder="0.00"></div>
          <div class="form-field full" id="activity-note-field"><label for="activity-note">Note *</label><textarea class="form-control" id="activity-note" name="note" maxlength="240" required placeholder="Add a brief business note"></textarea></div>`, "Save activity", (data) => {
          const customer = customerById(String(data.get("customerId")));
          const type = String(data.get("type"));
          const enteredItems = purchaseItemsEditor.getItems();
          const itemDetails = enteredItems.map((item) => ({ name: item.name.trim(), price: Number(item.price) }));
          const items = itemDetails.map((item) => item.name);
          const enteredOrderItems = orderItemsEditor.getItems();
          const orderItemDetails = enteredOrderItems.map((item) => ({ name: item.name.trim(), price: Number(item.price) }));
          const orderItems = orderItemDetails.map((item) => item.name);
          const amount = type === "purchase"
            ? itemDetails.reduce((sum, item) => sum + Math.round(item.price * 100), 0) / 100
            : type === "credit"
              ? Number(data.get("creditAmount"))
              : Number(type === "order" ? data.get("orderPaid") : data.get("amount"));
          const orderPricing = calculateOrderPrice(enteredOrderItems);
          const orderPrice = orderPricing.total;
          const paymentReceived = Number(data.get("paymentReceived"));
          if (!customer) {
            $("#form-error").textContent = "Type a customer name and select a match from the suggestions.";
            $("#form-error").classList.add("visible");
            $("#activity-customer-search").focus();
            renderCustomerSuggestions($("#activity-customer-search").value);
            return false;
          }
          if (type === "purchase" && (!enteredItems.length || enteredItems.length > 30 || enteredItems.some((item, index) =>
            !item.name.trim() || !item.price.trim() || !Number.isFinite(itemDetails[index].price) || itemDetails[index].price < 0
          ))) {
            $("#form-error").textContent = "Enter a name and a valid price for each item (up to 30 items).";
            $("#form-error").classList.add("visible");
            return false;
          }
          if (type === "payment" && (!Number.isFinite(amount) || amount <= 0 || amount > customer.balance)) {
            $("#form-error").textContent = `Enter a payment greater than zero and no more than ${formatMoney(customer.balance)}.`;
            $("#form-error").classList.add("visible");
            return false;
          }
          if (type === "order" && (!enteredOrderItems.length || enteredOrderItems.length > 30 || enteredOrderItems.some((item, index) =>
            !item.name.trim() || (item.price.trim() && (!Number.isFinite(orderItemDetails[index].price) || orderItemDetails[index].price < 0))
          ) || !orderPricing.valid || !Number.isFinite(amount) || amount < 0 ||
            (orderPrice === null ? amount > 0 : amount > orderPrice))) {
            $("#form-error").textContent = "Enter a name for each item and either leave all prices blank or enter a valid price for every item. An unpriced order cannot have a payment.";
            $("#form-error").classList.add("visible");
            return false;
          }
          if (type === "purchase") {
            if (!Number.isFinite(amount) || amount <= 0) {
              $("#form-error").textContent = "Enter a purchase total greater than zero.";
              $("#form-error").classList.add("visible");
              return false;
            }
            if (!Number.isFinite(paymentReceived) || paymentReceived < 0 || paymentReceived > amount) {
              $("#form-error").textContent = "Payment received must be zero or more and no greater than the purchase total.";
              $("#form-error").classList.add("visible");
              return false;
            }
          }
          if (type === "credit" && (!Number.isFinite(amount) || amount <= 0)) {
            $("#form-error").textContent = "Enter a credit amount greater than zero.";
            $("#form-error").classList.add("visible");
            return false;
          }
          const creditDeposit = type === "credit" ? Number(data.get("creditDeposit") || 0) : 0;
          if (type === "credit" && (!Number.isFinite(creditDeposit) || creditDeposit < 0 || creditDeposit > amount)) {
            $("#form-error").textContent = "Enter an initial deposit of zero or more that does not exceed the credit amount.";
            $("#form-error").classList.add("visible");
            return false;
          }
          const previousOrderState = type === "order" ? structuredClone(state) : null;
          if (type === "payment") {
            customer.balance = Math.max(0, customer.balance - amount);
            let remainingPayment = amount;
            state.purchases
              .filter((purchase) => purchase.customerId === customer.id)
              .sort((a, b) => a.date.localeCompare(b.date))
              .forEach((purchase) => {
                const outstanding = Math.max(0, Number(purchase.amount) - Number(purchase.amountPaid || 0));
                const applied = Math.min(remainingPayment, outstanding);
                purchase.amountPaid = Number(purchase.amountPaid || 0) + applied;
                remainingPayment -= applied;
              });
            if (customer.balance === 0) customer.status = "Current";
          }
          let purchaseId = null;
          if (type === "purchase") {
            customer.balance += amount;
            purchaseId = `p-${crypto.randomUUID()}`;
            state.purchases.unshift({
              id: purchaseId, customerId: customer.id,
              items, itemDetails, amount, amountPaid: 0, date: String(data.get("date")),
              dueDate: String(data.get("dueDate") || ""), note: String(data.get("note") || "").trim()
            });
          } else if (type === "credit") {
            purchaseId = `p-${crypto.randomUUID()}`;
            state.purchases.unshift({
              id: purchaseId, customerId: customer.id,
              items: ["Credit"], itemDetails: [{ name: "Credit", price: amount }],
              amount, amountPaid: creditDeposit, date: String(data.get("date")),
              dueDate: String(data.get("creditDueDate") || ""), note: "Standalone credit", source: "credit"
            });
            customer.balance = Math.max(0, Number(customer.balance || 0) + amount - creditDeposit);
          } else if (type === "order" && orderPrice !== null) {
            purchaseId = `p-${crypto.randomUUID()}`;
            state.purchases.unshift({
              id: purchaseId,
              customerId: customer.id,
              items: orderItems,
              itemDetails: orderItemDetails,
              amount: orderPrice,
              amountPaid: amount,
              date: String(data.get("date")),
              dueDate: "",
              note: "Customer order",
              source: "order"
            });
            customer.balance = Math.max(0, Number(customer.balance || 0) + orderPrice - amount);
          }
          const note = type === "purchase"
            ? `Purchased: ${items.join(", ")}${String(data.get("note")).trim() ? ` · ${String(data.get("note")).trim()}` : ""}`
            : type === "credit" ? (String(data.get("note")).trim() || "Credit added without a purchase")
            : type === "payment" ? (String(data.get("note")).trim() || "Payment recorded")
            : type === "order" ? orderItems.join(", ") : String(data.get("note")).trim();
          const activity = {
            id: `a-${crypto.randomUUID()}`, customerId: customer.id, type: type === "credit" ? "purchase" : type,
            ...(purchaseId ? { purchaseId } : {}),
            amount: type === "payment" || type === "purchase" || type === "credit" || type === "order" ? amount : 0,
            ...(type === "order" ? { price: orderPrice } : {}),
            ...(type === "order" ? { delivered: false } : {}),
            note,
            date: String(data.get("date"))
          };
          state.activities.unshift(activity);
          if (type === "credit" && creditDeposit > 0) {
            state.activities.unshift({
              id: `a-${crypto.randomUUID()}`, customerId: customer.id, purchaseId,
              type: "payment", amount: creditDeposit, note: "Initial deposit received",
              date: String(data.get("date"))
            });
          }
          if (type === "purchase" && paymentReceived > 0) {
            state.activities.unshift({
              id: `a-${crypto.randomUUID()}`, customerId: customer.id, purchaseId,
              type: "payment", amount: paymentReceived, note: "Payment received with purchase",
              date: String(data.get("date"))
            });
          }
          if (type === "order" && amount > 0) {
            state.activities.unshift({
              id: `a-${crypto.randomUUID()}`, customerId: customer.id, purchaseId,
              type: "payment", amount, note: "Payment received with order",
              date: String(data.get("date"))
            });
          }
          if (type === "purchase" || type === "credit") syncCustomerAccount(customer.id);
          if (!saveState() && type === "order") {
            state = previousOrderState;
            render();
            return;
          }
          render();
          if (type === "payment") showToast("Payment recorded and balance updated.");
          else if (type === "purchase") showToast("Purchase and payment details saved.");
          else if (type === "credit") showToast("Credit added without a purchase.");
          else if (type !== "order") showToast("Activity saved.");
        });
        const purchaseItemsEditor = createPurchaseItemsEditor(
          $("#purchase-item-list"), $("#add-purchase-item"), [{ name: "", price: "" }], $("#activity-amount")
        );
        const orderItemsEditor = createPurchaseItemsEditor(
          $("#order-item-list"), $("#add-order-item"), [{ name: "", price: "" }], $("#activity-order-price")
        );
        const customerSearch = $("#activity-customer-search");
        const customerIdInput = $("#activity-customer-id");
        const customerSuggestions = $("#activity-customer-options");
        const customerHint = $("#activity-customer-hint");
        let matchedCustomers = [];
        let activeCustomerIndex = -1;
        const updateActiveCustomer = () => {
          const options = customerSuggestions.querySelectorAll("[data-customer-id]");
          options.forEach((option, index) => {
            const active = index === activeCustomerIndex;
            option.classList.toggle("active", active);
            option.setAttribute("aria-selected", String(active));
          });
          if (activeCustomerIndex >= 0 && options[activeCustomerIndex]) {
            customerSearch.setAttribute("aria-activedescendant", options[activeCustomerIndex].id);
          } else {
            customerSearch.removeAttribute("aria-activedescendant");
          }
        };
        const renderCustomerSuggestions = (query) => {
          const normalized = query.trim().toLocaleLowerCase();
          const matchRank = (customer) => {
            const name = customer.name.toLocaleLowerCase();
            const email = String(customer.email || "").toLocaleLowerCase();
            const phone = String(customer.phone || "").toLocaleLowerCase();
            if (!normalized || name.startsWith(normalized)) return 0;
            if (name.split(/\s+/).some((part) => part.startsWith(normalized))) return 1;
            if (email.startsWith(normalized)) return 2;
            if (phone.startsWith(normalized)) return 3;
            return 3;
          };
          matchedCustomers = state.customers
            .filter((customer) => {
              const name = customer.name.toLocaleLowerCase();
              const email = String(customer.email || "").toLocaleLowerCase();
              const phone = String(customer.phone || "").toLocaleLowerCase();
              return !normalized || name.includes(normalized) || email.includes(normalized) || phone.includes(normalized);
            })
            .sort((a, b) => matchRank(a) - matchRank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
          activeCustomerIndex = -1;
          customerSuggestions.replaceChildren();
          if (!matchedCustomers.length) {
            const empty = document.createElement("div");
            empty.className = "customer-suggestion-empty";
            empty.setAttribute("role", "option");
            empty.setAttribute("aria-disabled", "true");
            empty.textContent = "No matching customers.";
            customerSuggestions.append(empty);
          } else {
            matchedCustomers.forEach((customer, index) => {
              const option = document.createElement("button");
              option.className = "customer-suggestion";
              option.id = `activity-customer-option-${index}`;
              option.type = "button";
              option.setAttribute("role", "option");
              option.setAttribute("aria-selected", String(customer.id === customerIdInput.value));
              option.dataset.customerId = customer.id;
              const name = document.createElement("span");
              name.className = "customer-suggestion-name";
              name.textContent = customer.name;
              const avatar = document.createElement("span");
              avatar.className = "customer-avatar customer-avatar-small";
              avatar.dataset.color = String(avatarColor(customer));
              avatar.setAttribute("aria-hidden", "true");
              avatar.textContent = initials(customer.name);
              const email = document.createElement("span");
              email.className = "customer-suggestion-meta";
              email.textContent = [customer.phone && `Phone: ${customer.phone}`, customer.email].filter(Boolean).join(" · ") || "No contact details";
              const copy = document.createElement("span");
              copy.className = "customer-suggestion-copy";
              copy.append(name, email);
              option.append(avatar, copy);
              customerSuggestions.append(option);
            });
          }
          customerSuggestions.hidden = false;
          customerSearch.setAttribute("aria-expanded", "true");
        };
        const selectCustomer = (customer) => {
          customerIdInput.value = customer.id;
          customerSearch.value = customer.name;
          customerHint.textContent = `${customer.name} selected. Type to change.`;
          customerSuggestions.hidden = true;
          customerSearch.setAttribute("aria-expanded", "false");
          customerSearch.removeAttribute("aria-activedescendant");
          activeCustomerIndex = -1;
        };
        customerSearch.addEventListener("focus", () => renderCustomerSuggestions(customerSearch.value));
        customerSearch.addEventListener("input", () => {
          customerIdInput.value = "";
          customerHint.textContent = "Choose a customer from the matching suggestions.";
          renderCustomerSuggestions(customerSearch.value);
        });
        customerSearch.addEventListener("blur", () => {
          window.setTimeout(() => {
            customerSuggestions.hidden = true;
            customerSearch.setAttribute("aria-expanded", "false");
            activeCustomerIndex = -1;
            updateActiveCustomer();
          }, 120);
        });
        customerSearch.addEventListener("keydown", (event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (customerSuggestions.hidden) renderCustomerSuggestions(customerSearch.value);
            if (matchedCustomers.length) {
              activeCustomerIndex = event.key === "ArrowDown"
                ? Math.min(activeCustomerIndex + 1, matchedCustomers.length - 1)
                : activeCustomerIndex <= 0 ? matchedCustomers.length - 1 : activeCustomerIndex - 1;
              updateActiveCustomer();
              event.preventDefault();
            }
          } else if (event.key === "Enter" && !customerSuggestions.hidden) {
            if (activeCustomerIndex < 0 && matchedCustomers.length === 1) activeCustomerIndex = 0;
            if (activeCustomerIndex >= 0) {
              selectCustomer(matchedCustomers[activeCustomerIndex]);
              event.preventDefault();
            } else {
              event.preventDefault();
            }
          } else if (event.key === "Escape" && !customerSuggestions.hidden) {
            customerSuggestions.hidden = true;
            customerSearch.setAttribute("aria-expanded", "false");
            event.preventDefault();
          }
        });
        customerSuggestions.addEventListener("pointerdown", (event) => {
          const option = event.target.closest("[data-customer-id]");
          const customer = option && customerById(option.dataset.customerId);
          if (customer) {
            event.preventDefault();
            selectCustomer(customer);
          }
        });
        customerSuggestions.addEventListener("click", (event) => {
          const option = event.target.closest("[data-customer-id]");
          const customer = option && customerById(option.dataset.customerId);
          if (customer) selectCustomer(customer);
        });
        $("#activity-type").addEventListener("change", (event) => {
          const isPayment = event.target.value === "payment";
          const isPurchase = event.target.value === "purchase";
          const isCredit = event.target.value === "credit";
          const isOrder = event.target.value === "order";
          $("#payment-amount-field").style.display = isPayment || isPurchase ? "grid" : "none";
          $("#payment-amount-field label").textContent = isPayment ? "Payment amount *" : isPurchase ? "Purchase total *" : "Amount paid to order *";
          const wasPurchase = $("#activity-amount").readOnly;
          $("#activity-amount").readOnly = isPurchase;
          $("#activity-amount").min = isPayment ? "0.01" : "0";
          $("#activity-amount").required = isPayment || isPurchase;
          $("#activity-order-paid").required = isOrder;
          purchaseItemsEditor.setRequired(isPurchase);
          orderItemsEditor.setRequired(isOrder, false);
          if (isPurchase) purchaseItemsEditor.updateTotal();
          else if (wasPurchase || !isPayment) $("#activity-amount").value = "";
          if (isOrder) orderItemsEditor.updateTotal();
          else $("#activity-order-paid").value = "0";
          $("#purchase-payment-field").style.display = isPurchase ? "grid" : "none";
          $("#purchase-final-date-field").style.display = isPurchase ? "grid" : "none";
          $("#purchase-items-field").style.display = isPurchase ? "grid" : "none";
          $("#credit-amount-field").style.display = isCredit ? "grid" : "none";
          $("#credit-deposit-field").style.display = isCredit ? "grid" : "none";
          $("#credit-due-date-field").style.display = isCredit ? "grid" : "none";
          $("#activity-credit-amount").required = isCredit;
          $("#order-item-field").style.display = isOrder ? "grid" : "none";
          $("#order-price-field").style.display = isOrder ? "grid" : "none";
          $("#order-payment-field").style.display = isOrder ? "grid" : "none";
          $("#activity-note-field").style.display = isPurchase || isOrder ? "none" : "grid";
          $("#activity-note").required = !isPurchase && !isOrder;
          if (isPayment && !$("#activity-note").value) $("#activity-note").value = "Payment recorded";
        });
        $("#activity-type").dispatchEvent(new Event("change"));
      };

      const localeDate = `${MONTH_NAMES[today.getMonth()]} ${today.getDate()}, ${today.getFullYear()}`;
      const activityCustomer = customerById(requestedCustomerId) || recycleBinEntryByCustomerId(requestedCustomerId)?.customer;
      const ratingRangeStart = $("#rating-range-start");
      const ratingRangeEnd = $("#rating-range-end");
      if (ratingRangeStart && ratingRangeEnd) {
        const todayValue = dateOffset(0);
        ratingRangeStart.value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
        ratingRangeEnd.value = todayValue;
        ratingRangeStart.max = todayValue;
        ratingRangeEnd.max = todayValue;
      }
      const managementViewCopy = {
        customers: {
          breadcrumb: "Customers",
          title: "All customers",
          subtitle: "Manage and review every customer and credit account.",
          customerTitle: "All customers"
        },
        outstanding: {
          breadcrumb: "Outstanding accounts",
          title: "Outstanding accounts",
          subtitle: "Customers with a balance remaining.",
          customerTitle: "Customers with outstanding balances"
        },
        overdue: {
          breadcrumb: "Needs attention",
          title: "Overdue accounts",
          subtitle: "Customer accounts marked overdue.",
          customerTitle: "Overdue accounts"
        },
        "payments-month": {
          breadcrumb: "Payments this month",
          title: "Payments this month",
          subtitle: `Payment activity recorded in ${MONTH_NAMES[today.getMonth()]} ${today.getFullYear()}.`,
          activityTitle: `Payments in ${MONTH_NAMES[today.getMonth()]}`
        },
        "payments-week": {
          breadcrumb: "Payments · 7 days",
          title: "Payments in the last 7 days",
          subtitle: "Payment activity received during the last 7 calendar days.",
          activityTitle: "Payments in the last 7 days"
        },
        activities: {
          breadcrumb: "Activity log",
          title: "All activities",
          subtitle: "Review the complete activity history for every customer.",
          activityTitle: "All recorded activity"
        },
        orders: {
          breadcrumb: "Orders",
          title: "Orders",
          subtitle: "Track in-progress and completed orders, amounts paid and fulfillment."
        },
        "customer-ratings": {
          breadcrumb: "Customer ratings",
          title: "Customer ratings",
          subtitle: "Compare patronage, repayment rates and recorded credit standing for a selected period."
        },
        "recycle-bin": {
          breadcrumb: "Recycle bin",
          title: "Recycle bin",
          subtitle: "Restore recently deleted customers or remove them permanently.",
        },
        "customer-activities": {
          breadcrumb: "Customer activity",
          title: activityCustomer ? `${activityCustomer.name}'s activity` : "Customer not found",
          subtitle: activityCustomer
            ? `Review all activity recorded for ${activityCustomer.name}.`
            : "This customer may have been deleted or is no longer available.",
          activityTitle: activityCustomer ? `Activity for ${activityCustomer.name}` : "Customer activity"
        }
      };
      const managementCopy = managementViewCopy[managementView];
      if (managementCopy) {
        $("#breadcrumb-label").textContent = managementCopy.breadcrumb;
        $("#page-title").textContent = managementCopy.title;
        $("#today-label").textContent = managementCopy.subtitle;
        if (managementCopy.customerTitle) $("#customer-panel-title").textContent = managementCopy.customerTitle;
        if (managementCopy.activityTitle) $("#activity-panel-title").textContent = managementCopy.activityTitle;
      } else {
        $("#today-label").textContent = `Customer account · Local workspace · ${localeDate}`;
      }
      if (managementView === "customer-activities" && activityCustomer) {
        $("#page-title").innerHTML = customerHeadingMarkup(activityCustomer, `${activityCustomer.name}'s activity`);
        $("#page-title").classList.add("customer-page-title");
        $("#activity-panel-title").innerHTML = customerHeadingMarkup(
          activityCustomer,
          `Activity for ${activityCustomer.name}`,
          "customer-avatar-small"
        );
        $("#activity-panel-title").classList.add("customer-panel-title");
      }
      if (managementView === "customer-ratings") {
        const ratingsNav = $("#customer-ratings-nav");
        ratingsNav.classList.add("active");
        ratingsNav.setAttribute("aria-current", "page");
        const managementNav = document.querySelector('.nav-item[href="management.html"]');
        managementNav.classList.remove("active");
        managementNav.removeAttribute("aria-current");
      }
      $("#add-customer-button").addEventListener("click", addCustomer);
      $("#log-activity-button").addEventListener("click", () => logActivity());
      const customerEditNameButton = $("#customer-edit-name");
      if (customerEditNameButton) {
        customerEditNameButton.addEventListener("click", () => {
          if (managementView === "customer-activities" && requestedCustomerId) {
            editCustomerName(requestedCustomerId);
          }
        });
      }
      $("#customer-search").addEventListener("input", renderCustomers);
      $("#status-filter").addEventListener("change", renderCustomers);
      if (ratingRangeStart && ratingRangeEnd) {
        ratingRangeStart.addEventListener("change", renderCustomerRatings);
        ratingRangeEnd.addEventListener("change", renderCustomerRatings);
        $("#rating-sort").addEventListener("change", renderCustomerRatings);
        $("#rating-patronage-weight").addEventListener("input", renderCustomerRatings);
      }
      const ordersStatusFilter = $("#orders-status-filter");
      const ordersSort = $("#orders-sort");
      const orderRows = $("#order-rows");
      if (ordersStatusFilter && ordersSort && orderRows) {
        ordersStatusFilter.value = requestedOrdersFilter;
        ordersStatusFilter.addEventListener("change", renderOrders);
        ordersSort.addEventListener("change", renderOrders);
        orderRows.addEventListener("click", (event) => {
          const editButton = event.target.closest("[data-edit-order]");
          if (editButton) {
            editActivity(editButton.dataset.editOrder);
            return;
          }
          const deleteButton = event.target.closest("[data-delete-order]");
          if (deleteButton) {
            const activity = state.activities.find((item) => item.id === deleteButton.dataset.deleteOrder);
            if (activity) deleteOrderRecord(activity.customerId, activity.id);
          }
        });
        orderRows.addEventListener("change", (event) => {
          const statusMenu = event.target.closest("[data-order-status]");
          if (statusMenu) toggleOrderDelivered(statusMenu.dataset.orderStatus, statusMenu.value === "delivered");
        });
      }
      $("#customer-sort").addEventListener("change", (event) => {
        customerSort = event.target.value;
        renderCustomers();
        document.querySelectorAll(".sort-button").forEach((button) => {
          button.classList.toggle("active", button.dataset.sort === customerSort.split("-")[0]);
          button.querySelector(".sort-arrow").textContent =
            button.dataset.sort === customerSort.split("-")[0]
              ? (customerSort.endsWith("desc") ? "↓" : "↑")
              : "";
        });
      });
      document.querySelector("thead").addEventListener("click", (event) => {
        const button = event.target.closest("[data-sort]");
        if (!button) return;
        const key = button.dataset.sort;
        const [activeKey, activeDirection] = customerSort.split("-");
        const direction = key === activeKey && activeDirection === "asc" ? "desc" : "asc";
        customerSort = `${key}-${direction}`;
        $("#customer-sort").value = key === "status" ? "status-asc" : customerSort;
        renderCustomers();
        document.querySelectorAll(".sort-button").forEach((headerButton) => {
          headerButton.classList.toggle("active", headerButton.dataset.sort === key);
          headerButton.querySelector(".sort-arrow").textContent =
            headerButton.dataset.sort === key ? (direction === "desc" ? "↓" : "↑") : "";
        });
      });
      $("#customer-rows").addEventListener("click", (event) => {
        const activityButton = event.target.closest("[data-add-activity]");
        if (activityButton) {
          logActivity(activityButton.dataset.addActivity);
          return;
        }
        const editButton = event.target.closest("[data-edit-customer]");
        if (editButton) {
          editCustomerName(editButton.dataset.editCustomer);
          return;
        }
        const shareButton = event.target.closest("[data-share-customer]");
        if (shareButton) {
          chooseCustomerShareOptions(shareButton.dataset.shareCustomer);
          return;
        }
        const deleteButton = event.target.closest("[data-delete-customer]");
        if (deleteButton) {
          deleteCustomer(deleteButton.dataset.deleteCustomer);
          return;
        }
        const historyButton = event.target.closest("[data-history]");
        if (historyButton) {
          showPurchaseHistory(historyButton.dataset.history);
          return;
        }
        const button = event.target.closest("[data-payment]");
        if (button) logActivity(button.dataset.payment);
      });
      $("#activity-list").addEventListener("click", (event) => {
        const shareButton = event.target.closest("[data-share-activity]");
        if (shareButton) {
          shareLoggedActivity(shareButton.dataset.shareActivity);
          return;
        }
        const button = event.target.closest("[data-edit-activity]");
        if (button) {
          editActivity(button.dataset.editActivity);
          return;
        }
        const deleteButton = event.target.closest("[data-delete-activity]");
        if (deleteButton) deleteActivityRecord(deleteButton.dataset.deleteActivity);
      });
      $("#activity-list").addEventListener("change", (event) => {
        const checkbox = event.target.closest("[data-deliver-order]");
        if (checkbox) toggleOrderDelivered(checkbox.dataset.deliverOrder, checkbox.checked);
        const statusMenu = event.target.closest("[data-order-status]");
        if (statusMenu) toggleOrderDelivered(statusMenu.dataset.orderStatus, statusMenu.value === "delivered");
      });
      const activityRangeStart = $("#activity-range-start");
      const activityRangeEnd = $("#activity-range-end");
      const activityTypeFilter = $("#activity-type-filter");
      if (activityRangeStart && activityRangeEnd) {
        activityRangeStart.addEventListener("change", renderActivities);
        activityRangeEnd.addEventListener("change", renderActivities);
        activityTypeFilter.addEventListener("change", renderActivities);
        $("#clear-activity-range").addEventListener("click", () => {
          activityRangeStart.value = "";
          activityRangeEnd.value = "";
          activityTypeFilter.value = "all";
          renderActivities();
        });
      }
      const recycleBinList = $("#recycle-bin-list");
      if (recycleBinList) {
        recycleBinList.addEventListener("click", (event) => {
          const restoreButton = event.target.closest("[data-restore-recycle-bin]");
          if (restoreButton) {
            restoreRecycleBinCustomer(restoreButton.dataset.restoreRecycleBin);
            return;
          }
          const deleteButton = event.target.closest("[data-delete-recycle-bin]");
          if (deleteButton) permanentlyDeleteRecycleBinCustomer(deleteButton.dataset.deleteRecycleBin);
        });
      }
      const viewActivityButton = $("#view-activity-button");
      if (viewActivityButton) {
        viewActivityButton.addEventListener("click", () => setView(activeView === "activity" ? "overview" : "activity"));
      }
      const customerRecordPaymentButton = $("#customer-record-payment");
      if (customerRecordPaymentButton) {
        customerRecordPaymentButton.addEventListener("click", () => logActivity(requestedCustomerId));
      }
      if (recordActivityButton) {
        recordActivityButton.addEventListener("click", () => logActivity(requestedCustomerId));
      }
      if (customerShareReportButton) {
        customerShareReportButton.addEventListener("click", () => chooseCustomerShareOptions(requestedCustomerId));
      }
      if (customerAppreciationShareButton) {
        customerAppreciationShareButton.addEventListener("click", () => sharePaymentAppreciation(requestedCustomerId));
      }
      document.querySelectorAll(".nav-item[data-view]").forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));
      const backupPromptEnabledKey = `${STORAGE_KEY}-backup-prompt-enabled`;
      const backupPromptEnabled = $("#backup-prompt-enabled");
      const backupPromptBackdrop = $("#backup-prompt-backdrop");
      try {
        const savedBackupPromptSetting = localStorage.getItem(backupPromptEnabledKey);
        if (backupPromptEnabled) backupPromptEnabled.checked = savedBackupPromptSetting !== "false";
      } catch (error) {
        console.error("Could not read the backup prompt setting:", error);
        showToast("Could not read the backup prompt setting.");
      }
      if (backupPromptEnabled) {
        backupPromptEnabled.addEventListener("change", () => {
          try {
            localStorage.setItem(backupPromptEnabledKey, String(backupPromptEnabled.checked));
          } catch (error) {
            console.error("Could not save the backup prompt setting:", error);
            showToast("Could not save the backup prompt setting.");
          }
        });
      }
      const closeBackupPrompt = () => {
        if (backupPromptBackdrop) backupPromptBackdrop.classList.remove("open");
      };
      const showStartupBackupPrompt = () => {
        if (!backupPromptEnabled?.checked || !backupPromptBackdrop) return;
        const shownKey = `${STORAGE_KEY}-backup-prompt-shown`;
        try {
          if (sessionStorage.getItem(shownKey) === "true") return;
          sessionStorage.setItem(shownKey, "true");
        } catch (error) {
          console.error("Could not record the startup backup prompt state:", error);
        }
        backupPromptBackdrop.classList.add("open");
        $("#startup-backup-button").focus();
      };
      let internalNavigationRequested = false;
      document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const link = event.target.closest("a[href]");
        if (!link || (link.target && link.target !== "_self") || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const destination = new URL(link.href, window.location.href);
        if (destination.origin === window.location.origin &&
          (destination.pathname !== window.location.pathname || destination.search !== window.location.search)) {
          internalNavigationRequested = true;
        }
      }, true);
      window.addEventListener("beforeunload", (event) => {
        if (!backupPromptEnabled?.checked || internalNavigationRequested) return;
        // Browsers only allow a generic native confirmation while a page is closing.
        event.preventDefault();
        event.returnValue = "";
      });
      const backupMenu = $(".backup-menu");
      const closeBackupMenu = () => {
        if (backupMenu) backupMenu.open = false;
      };
      document.addEventListener("click", (event) => {
        if (backupMenu?.open && !backupMenu.contains(event.target)) closeBackupMenu();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && backupMenu?.open) {
          closeBackupMenu();
          backupMenu.querySelector("summary").focus();
        }
      });
      const exportBackupButton = $("#export-backup-button");
      const downloadBackup = () => {
        const backup = createBackupPayload(state);
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download = `ethereal-collections-backup-${dateOffset(0)}.json`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      };
      const downloadBackupWithMessage = (message) => {
        try {
          downloadBackup();
          showToast(message);
        } catch (error) {
          console.error("Could not download backup:", error);
          showToast("Could not download the backup.");
        }
      };
      const copyBackupForSharing = async (backupText) => {
        if (!navigator.clipboard?.writeText) return false;
        try {
          await navigator.clipboard.writeText(backupText);
          showToast("Backup copied. Paste it into another app or save it as a .json file.");
          return true;
        } catch (error) {
          console.error("Could not copy backup for sharing:", error);
          return false;
        }
      };
      if (exportBackupButton) {
        exportBackupButton.addEventListener("click", () => {
          closeBackupMenu();
          downloadBackupWithMessage("Backup downloaded.");
        });
      }
      const shareBackupButton = $("#share-backup-button");
      if (shareBackupButton) {
        shareBackupButton.addEventListener("click", async () => {
          closeBackupMenu();
          let backupText = "";
          try {
            const backup = createBackupPayload(state);
            backupText = JSON.stringify(backup, null, 2);
            const blob = new Blob([backupText], { type: "application/json" });
            const filename = `ethereal-collections-backup-${dateOffset(0)}.json`;
            const title = "Ethereal Collections backup";
            if (typeof navigator.share === "function") {
              const file = typeof File === "undefined" ? null : new File([blob], filename, { type: "application/json" });
              const isAndroid = /Android/i.test(navigator.userAgent || "") ||
                navigator.userAgentData?.platform === "Android";
              if (file && (isAndroid || typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] }))) {
                await navigator.share({ files: [file], title, text: "Backup file for Ethereal Collections." });
                showToast("Backup shared.");
                return;
              }
              const textShare = { title, text: backupText };
              if (typeof navigator.canShare !== "function" || navigator.canShare(textShare)) {
                await navigator.share(textShare);
                showToast("Backup shared as JSON text.");
                return;
              }
            }
            if (await copyBackupForSharing(backupText)) return;
            downloadBackupWithMessage("Backup downloaded. This browser cannot share or copy backup data.");
          } catch (error) {
            if (error?.name === "AbortError") return;
            console.error("Could not share backup:", error);
            if (backupText && await copyBackupForSharing(backupText)) return;
            downloadBackupWithMessage("Backup downloaded. Sharing was unavailable.");
          }
        });
      }
      const restoreBackupButton = $("#restore-backup-button");
      const restoreBackupFile = $("#restore-backup-file");
      if (restoreBackupButton && restoreBackupFile) {
        restoreBackupButton.addEventListener("click", () => {
          closeBackupMenu();
          try {
            restoreBackupFile.click();
          } catch (error) {
            console.error("Could not open backup file picker:", error);
            showToast("Could not open the backup file picker.");
          }
        });
        restoreBackupFile.addEventListener("change", async () => {
          const file = restoreBackupFile.files[0];
          if (!file) return;
          try {
            const parsedBackup = JSON.parse(await file.text());
            const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
            const hasText = (value) => typeof value === "string" && value.trim().length > 0;
            const hasAmount = (value) => Number.isFinite(Number(value)) && Number(value) >= 0;
            const backup = isObject(parsedBackup) && isObject(parsedBackup.state) && Number.isSafeInteger(parsedBackup.revision)
              ? { ...parsedBackup.state, version: 1 }
              : parsedBackup;
            if (!isObject(backup) || backup.version !== 1 ||
              !Array.isArray(backup.customers) || !Array.isArray(backup.purchases) || !Array.isArray(backup.activities) ||
              (backup.recycleBin !== undefined && !Array.isArray(backup.recycleBin))) {
              throw new Error("The selected file is not a supported Ethereal Collections backup.");
            }
            backup.purchases.forEach((purchase) => {
              if (isObject(purchase) && purchase.amountPaid === undefined) purchase.amountPaid = 0;
            });
            (backup.recycleBin || []).forEach((entry) => {
              if (!isObject(entry) || !Array.isArray(entry.purchases)) return;
              entry.purchases.forEach((purchase) => {
                if (isObject(purchase) && purchase.amountPaid === undefined) purchase.amountPaid = 0;
              });
            });
            const customerIds = new Set();
            const purchaseIds = new Set();
            const isUniqueId = (collection, id) => {
              if (!hasText(id) || collection.has(id)) return false;
              collection.add(id);
              return true;
            };
            const validStatuses = new Set(["Current", "Due soon", "Overdue"]);
            if (!backup.customers.every((customer) => isObject(customer) &&
              isUniqueId(customerIds, customer.id) && hasText(customer.name) &&
              hasAmount(customer.balance) && validStatuses.has(customer.status))) {
              throw new Error("The backup contains invalid or duplicate customer records.");
            }
            if (!backup.purchases.every((purchase) => isObject(purchase) &&
              isUniqueId(purchaseIds, purchase.id) && customerIds.has(purchase.customerId) &&
              Array.isArray(purchase.items) && purchase.items.every(hasText) &&
              hasAmount(purchase.amount) && hasAmount(purchase.amountPaid) && hasText(purchase.date))) {
              throw new Error("The backup contains invalid purchase records.");
            }
            const validActivityTypes = new Set(["payment", "purchase", "order", "reminder", "note"]);
            const activityIds = new Set();
            if (!backup.activities.every((activity) => isObject(activity) &&
              isUniqueId(activityIds, activity.id) && customerIds.has(activity.customerId) &&
              validActivityTypes.has(activity.type) && hasText(activity.date) &&
              hasAmount(activity.amount ?? 0))) {
              throw new Error("The backup contains invalid activity records.");
            }
            const recycleBinIds = new Set();
            const recycledCustomerIds = new Set(customerIds);
            const recycledPurchaseIds = new Set(purchaseIds);
            const recycledActivityIds = new Set(activityIds);
            const recycleBin = backup.recycleBin || [];
            if (!recycleBin.every((entry) => isObject(entry) &&
              isUniqueId(recycleBinIds, entry.id) && isObject(entry.customer) &&
              isUniqueId(recycledCustomerIds, entry.customer.id) && hasText(entry.customer.name) &&
              hasAmount(entry.customer.balance) && validStatuses.has(entry.customer.status) &&
              hasText(entry.deletedAt) && Number.isFinite(Date.parse(entry.deletedAt)) &&
              Array.isArray(entry.purchases) && entry.purchases.every((purchase) => isObject(purchase) &&
                isUniqueId(recycledPurchaseIds, purchase.id) && purchase.customerId === entry.customer.id &&
                Array.isArray(purchase.items) && purchase.items.every(hasText) &&
                hasAmount(purchase.amount) && hasAmount(purchase.amountPaid) && hasText(purchase.date)) &&
              Array.isArray(entry.activities) && entry.activities.every((activity) => isObject(activity) &&
                isUniqueId(recycledActivityIds, activity.id) && activity.customerId === entry.customer.id &&
                validActivityTypes.has(activity.type) && hasText(activity.date) &&
                hasAmount(activity.amount ?? 0)))) {
              throw new Error("The backup contains invalid recycle bin records.");
            }
            if (!window.confirm("Restoring this backup will replace the records stored in this browser. Continue?")) {
              return;
            }
            const previousState = state;
            state = {
              customers: backup.customers,
              purchases: backup.purchases,
              activities: backup.activities,
              recycleBin: recycleBin.filter((entry) => Date.now() < Date.parse(entry.deletedAt) + RECYCLE_RETENTION_MS)
            };
            if (!saveState()) {
              state = previousState;
              render();
              return;
            }
            render();
            scheduleRecycleBinCleanup();
            showToast("Backup restored.");
          } catch (error) {
            console.error("Could not restore customer records:", error);
            showToast(error instanceof Error ? error.message : "The backup could not be restored.");
          } finally {
            restoreBackupFile.value = "";
          }
        });
      }
      const startupBackupButton = $("#startup-backup-button");
      const startupRestoreButton = $("#startup-restore-button");
      const startupBackupDismissButton = $("#startup-backup-dismiss");
      if (startupBackupButton) {
        startupBackupButton.addEventListener("click", () => {
          closeBackupPrompt();
          downloadBackup();
        });
      }
      if (startupRestoreButton && restoreBackupFile) {
        startupRestoreButton.addEventListener("click", () => {
          closeBackupPrompt();
          restoreBackupFile.click();
        });
      }
      if (startupBackupDismissButton) startupBackupDismissButton.addEventListener("click", closeBackupPrompt);
      if (backupPromptBackdrop) {
        backupPromptBackdrop.addEventListener("click", (event) => {
          if (event.target === backupPromptBackdrop) closeBackupPrompt();
        });
      }
      const closeModal = () => {
        $("#modal-backdrop").classList.remove("open");
        document.body.classList.remove("modal-open");
      };
      $("#modal-close").addEventListener("click", closeModal);
      $("#modal-cancel").addEventListener("click", closeModal);
      $("#modal-backdrop").addEventListener("click", (event) => {
        const editRecordButton = event.target.closest("[data-edit-record-activity]");
        if (editRecordButton) {
          editActivity(editRecordButton.dataset.editRecordActivity);
          return;
        }
        const deleteItemButton = event.target.closest("[data-delete-purchase-item]");
        if (deleteItemButton) {
          deletePurchaseItem(
            deleteItemButton.dataset.purchaseCustomer,
            deleteItemButton.dataset.deletePurchaseItem,
            deleteItemButton.dataset.itemIndex
          );
          return;
        }
        const deletePurchaseButton = event.target.closest("[data-delete-purchase]");
        if (deletePurchaseButton) {
          const purchaseId = deletePurchaseButton.dataset.deletePurchase;
          deletePurchaseRecord(deletePurchaseButton.dataset.purchaseCustomer, purchaseId);
          return;
        }
        const deleteOrderButton = event.target.closest("[data-delete-unlinked-order]");
        if (deleteOrderButton) {
          const activityId = deleteOrderButton.dataset.deleteUnlinkedOrder;
          const activity = state.activities.find((item) => item.id === activityId);
          if (activity) deleteUnlinkedOrder(activity.customerId, activityId);
          return;
        }
        if (event.target === $("#modal-backdrop")) closeModal();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          closeModal();
          closeBackupPrompt();
        }
      });
      const startApplication = () => {
        setLocalStatus(storageLoadError ? "Storage issue" : "Saved locally", storageLoadError ? "error" : "saved");
        render();
        if (storageLoadError) showToast("Saved records could not be read from this browser.");
        if (purchasesLinked) saveState();
        syncOrdersWithPurchases();
        purgeExpiredRecycleBin();
        render();
        scheduleRecycleBinCleanup();
        showStartupBackupPrompt();
      };
      startApplication();
    })();
