'use strict';

/**
 * EmailService
 *
 * Sends emails via Gmail using Nodemailer.
 *
 * Auth strategy (in priority order):
 *   1. Gmail App Password — set GMAIL_APP_PASSWORD in .env
 *      Simpler; no OAuth token expiry issues.
 *      Generate at: Google Account → Security → 2-Step Verification → App Passwords
 *
 *   2. Gmail OAuth2 — set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN
 *      Legacy; tokens can expire after ~6 months of inactivity.
 *
 * Common env vars for both:
 *   EMAIL_USER – the Gmail address used as "From"
 */

const nodemailer = require('nodemailer');
const logger     = require('../../config/logger');
const env        = require('../../config/env');

class EmailService {
  constructor() {
    this._transporter = null;
  }

  // ---------------------------------------------------------------------------
  // Transporter setup
  // ---------------------------------------------------------------------------

  _getTransporter() {
    if (this._transporter) return this._transporter;

    if (env.GMAIL_APP_PASSWORD) {
      // Strategy 1: App Password (SMTP with plain auth)
      this._transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        auth: {
          user: env.EMAIL_USER,
          pass: env.GMAIL_APP_PASSWORD,
        },
        tls: { rejectUnauthorized: false },
      });
      logger.info('[EmailService] Using Gmail App Password (SMTP)');

    } else if (env.GMAIL_CLIENT_ID && env.GMAIL_REFRESH_TOKEN) {
      // Strategy 2: OAuth2
      this._transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
          type:         'OAuth2',
          user:         env.EMAIL_USER,
          clientId:     env.GMAIL_CLIENT_ID,
          clientSecret: env.GMAIL_CLIENT_SECRET,
          refreshToken: env.GMAIL_REFRESH_TOKEN,
        },
      });
      logger.info('[EmailService] Using Gmail OAuth2');

    } else {
      throw new Error(
        '[EmailService] No email credentials configured. ' +
        'Set GMAIL_APP_PASSWORD (recommended) or GMAIL_CLIENT_ID + GMAIL_REFRESH_TOKEN in .env'
      );
    }

    // Verify connection on first creation (non-blocking)
    this._transporter.verify((err) => {
      if (err) {
        logger.error('[EmailService] Transporter verification failed', { error: err.message });
        // Force re-creation next call
        this._transporter = null;
      } else {
        logger.info('[EmailService] Email transporter ready');
      }
    });

    return this._transporter;
  }

  // ---------------------------------------------------------------------------
  // sendEmail
  // ---------------------------------------------------------------------------

  /**
   * @param {string} to
   * @param {string} subject
   * @param {string} html   – HTML body (plain text is also sent as fallback)
   * @param {object} [opts] – cc, bcc, replyTo, attachments
   */
  async sendEmail(to, subject, html, opts = {}) {
    if (!to || !subject || !html) {
      throw new Error('[EmailService] sendEmail requires to, subject, and html');
    }

    if (!env.EMAIL_USER) {
      throw new Error('[EmailService] EMAIL_USER is not configured');
    }

    const mailOptions = Object.assign(
      {
        from:    `"LeadGen Platform" <${env.EMAIL_USER}>`,
        to,
        subject,
        html,
        text:    html.replace(/<[^>]+>/g, ''),
      },
      opts
    );

    try {
      const info = await this._getTransporter().sendMail(mailOptions);

      logger.info('[EmailService] Email sent', {
        to,
        subject,
        messageId: info.messageId,
      });

      return {
        messageId: info.messageId,
        response:  info.response,
      };

    } catch (err) {
      logger.error('[EmailService] Failed to send email', {
        to,
        subject,
        error: err.message,
      });

      // Reset transporter so next call re-creates it (handles expired tokens)
      if (
        err.message?.toLowerCase().includes('invalid login') ||
        err.message?.toLowerCase().includes('invalid credentials') ||
        err.message?.toLowerCase().includes('token') ||
        err.responseCode === 535
      ) {
        this._transporter = null;
        throw new Error('[EmailService] Gmail authentication failed — check GMAIL_APP_PASSWORD or OAuth credentials in .env');
      }

      if (err.responseCode === 550 || err.message?.includes('550')) {
        throw new Error('[EmailService] Recipient address rejected (550): ' + to);
      }

      if (err.message?.toLowerCase().includes('quota')) {
        throw new Error('[EmailService] Gmail daily sending quota exceeded');
      }

      throw new Error('[EmailService] Failed to send email to ' + to + ': ' + err.message);
    }
  }

  // ---------------------------------------------------------------------------
  // Status helpers
  // ---------------------------------------------------------------------------

  isConfigured() {
    return !!(env.EMAIL_USER && (env.GMAIL_APP_PASSWORD || (env.GMAIL_CLIENT_ID && env.GMAIL_REFRESH_TOKEN)));
  }

  resetTransporter() {
    if (this._transporter) {
      this._transporter.close();
      this._transporter = null;
      logger.info('[EmailService] Transporter reset');
    }
  }
}

module.exports = new EmailService();
