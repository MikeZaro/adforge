/**
 * LeadScout - LinkedIn Profile Scraper (Content Script)
 * 
 * This script runs on LinkedIn profile pages and can be queried
 * by the popup to extract profile data.
 * 
 * Note: LinkedIn's DOM structure changes frequently. These selectors
 * are based on March 2026 layout and may need updates.
 */

// DOM Selectors for LinkedIn Profile Elements
const SELECTORS = {
  // Primary name selector (works on most profiles)
  name: 'h1.text-heading-xlarge',
  nameFallback: 'h1.inline.t-24.v-align-middle.break-words',
  
  // Headline (job title + company usually)
  headline: 'div.text-body-medium.break-words',
  headlineFallback: '.pv-text-details__left-panel .text-body-medium',
  
  // Location
  location: 'span.text-body-small.inline.t-black--light.break-words',
  locationFallback: '.pv-top-card--list-bullet .text-body-small',
  
  // About section
  aboutSection: '#about',
  aboutText: '.inline-show-more-text',
  
  // Experience section
  experienceSection: '#experience',
  experienceItem: '.artdeco-list__item',
  experienceTitle: '.t-bold span[aria-hidden="true"]',
  experienceCompany: '.t-normal span[aria-hidden="true"]',
  
  // Recent posts/activity
  recentPosts: '.feed-shared-update-v2 span.break-words',
  activityPosts: '.pv-recent-activity-section .feed-shared-text span'
};

/**
 * Safely get text content from a selector
 * @param {string} selector - CSS selector
 * @param {Element} context - Optional parent element
 * @returns {string} Text content or empty string
 */
function getText(selector, context = document) {
  const element = context.querySelector(selector);
  return element ? element.textContent.trim() : '';
}

/**
 * Get text from first matching selector
 * @param {...string} selectors - CSS selectors to try
 * @returns {string} Text content or empty string
 */
function getTextFromAny(...selectors) {
  for (const selector of selectors) {
    const text = getText(selector);
    if (text) return text;
  }
  return '';
}

/**
 * Get array of texts from multiple matching elements
 * @param {string} selector - CSS selector
 * @param {number} limit - Maximum number of results
 * @returns {string[]} Array of text contents
 */
function getTexts(selector, limit = 5) {
  const elements = document.querySelectorAll(selector);
  return Array.from(elements)
    .slice(0, limit)
    .map(el => el.textContent.trim())
    .filter(text => text.length > 0 && text.length < 500); // Filter out empty and overly long
}

/**
 * Extract company name from headline
 * @param {string} headline - Full headline text
 * @returns {string} Company name or empty string
 */
function extractCompanyFromHeadline(headline) {
  if (!headline) return '';
  
  // Common patterns: "Role at Company", "Role @ Company", "Role | Company"
  const patterns = [
    /(?:at|@)\s+([^|•\n]+)/i,
    /\|\s*([^|•\n]+)$/,
    /•\s*([^•\n]+)$/
  ];
  
  for (const pattern of patterns) {
    const match = headline.match(pattern);
    if (match) return match[1].trim();
  }
  
  return '';
}

/**
 * Extract current role from headline or experience
 * @param {string} headline - Full headline text
 * @returns {string} Role title
 */
function extractRoleFromHeadline(headline) {
  if (!headline) return '';
  
  // Take first part before separators
  return headline.split(/[|•@]/)[0].trim();
}

/**
 * Main extraction function - called by popup
 * @returns {Object} Extracted profile data
 */
function extractProfileData() {
  // Basic info
  const name = getTextFromAny(SELECTORS.name, SELECTORS.nameFallback);
  const headline = getTextFromAny(SELECTORS.headline, SELECTORS.headlineFallback);
  const location = getTextFromAny(SELECTORS.location, SELECTORS.locationFallback);
  
  // About section
  let about = '';
  const aboutSection = document.querySelector(SELECTORS.aboutSection);
  if (aboutSection) {
    const section = aboutSection.closest('section');
    if (section) {
      about = getText(SELECTORS.aboutText, section);
    }
  }
  
  // Experience section - current role and company
  let currentRole = '';
  let company = '';
  const expSection = document.querySelector(SELECTORS.experienceSection);
  if (expSection) {
    const section = expSection.closest('section');
    if (section) {
      const firstJob = section.querySelector(SELECTORS.experienceItem);
      if (firstJob) {
        currentRole = getText(SELECTORS.experienceTitle, firstJob);
        company = getText(SELECTORS.experienceCompany, firstJob);
      }
    }
  }
  
  // Fallback to headline parsing if experience not found
  if (!company) {
    company = extractCompanyFromHeadline(headline);
  }
  if (!currentRole) {
    currentRole = extractRoleFromHeadline(headline);
  }
  
  // Recent posts
  let recentPosts = getTexts(SELECTORS.recentPosts, 3);
  if (recentPosts.length === 0) {
    recentPosts = getTexts(SELECTORS.activityPosts, 3);
  }
  
  return {
    name,
    headline,
    location,
    about: about.substring(0, 500), // Limit size
    company,
    currentRole,
    recentPosts
  };
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'extractProfile') {
    try {
      const profileData = extractProfileData();
      sendResponse({ success: true, data: profileData });
    } catch (error) {
      sendResponse({ success: false, error: error.message });
    }
  }
  return true; // Keep channel open for async response
});

// Log that content script loaded (for debugging)
console.log('LeadScout: Content script loaded on', window.location.href);
